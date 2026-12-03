import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { getPartnerId, created, badRequest, serverError } from "@/lib/partner-api-helpers";
import {
  buildPreapprovalOffer,
  decideSubscribe,
} from "@/lib/partner-subscription-offer";
import { MP_PREAPPROVAL_CANCEL_STATUS } from "@/lib/subscription-cancel";
import { reportOperationalError } from "@/lib/system-event-store";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * POST /api/partner/plans/subscribe
 * Inicia assinatura Premium via Mercado Pago Preapproval.
 * Body: { plan_slug: "premium" }
 * Retorna: { init_point, preapproval_id }
 *
 * Fluxo (T5 — remote-first, spec 4.1):
 * 1. Valida plano Premium ativo e ausência de assinatura vigente incompatível.
 * 2. Preapproval anterior → cancela NO MP ANTES de qualquer escrita local;
 *    falha remota → 502 e o plano local fica intocado.
 * 3. Cria o preapproval novo com `reference_id` estável + oferta do parceiro.
 * 4. Só então grava local: vigente anterior → cancelled, nova → pending
 *    (o plano atual nunca muda enquanto pendente).
 *
 * Duplo clique/retry: a assinatura vigente anterior é cancelada no MP antes
 * da nova criação e o índice parcial ux_partner_subscriptions_vigente (T2)
 * permite no máximo UMA vigente por parceiro — nunca dois preapprovals
 * cobrando ao mesmo tempo.
 */
export async function POST(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const planSlug = body?.plan_slug?.toString().trim() ?? "";
    if (planSlug !== "premium") {
      return badRequest("Apenas o plano Premium pode ser assinado via Mercado Pago");
    }

    // Busca plano Premium
    const { data: plan, error: planError } = await admin
      .from("partner_plans")
      .select("*")
      .eq("slug", "premium")
      .eq("is_active", true)
      .single();

    if (planError || !plan) {
      return badRequest("Plano Premium não encontrado ou inativo");
    }

    // Parceiro: e-mail (payer_email) + elegibilidade da oferta de lançamento
    const { data: partnerData, error: partnerError } = await admin
      .from("partners")
      .select("email, launch_offer_used_at")
      .eq("id", partnerId)
      .single();
    if (partnerError || !partnerData) {
      return serverError("Parceiro não encontrado", partnerError);
    }

    // 1. Assinatura vigente (no máximo uma — índice parcial da T2)
    const { data: vigente, error: vigenteError } = await admin
      .from("partner_subscriptions")
      .select("id, status, mp_preapproval_id")
      .eq("partner_id", partnerId)
      .in("status", ["pending", "active", "grace_period"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (vigenteError) throw vigenteError;

    const decision = decideSubscribe(vigente);
    if (decision === "conflict") {
      return NextResponse.json(
        {
          error:
            "Você já possui uma assinatura Premium em andamento. Cancele a atual antes de assinar de novo.",
        },
        { status: 409 }
      );
    }

    // Oferta (4.1 elegível / 4.2 inelegível)
    const offer = buildPreapprovalOffer({
      eligible: partnerData.launch_offer_used_at == null,
      normalPrice: Number(plan.price_monthly ?? 49.99),
      promoPrice: Number(plan.promo_price ?? 34.99),
    });

    const mpAccessToken = process.env.MP_ACCESS_TOKEN;
    if (!mpAccessToken) {
      return serverError("Mercado Pago não configurado no servidor");
    }

    // 2. REMOTE-FIRST: cancela o preapproval anterior no MP antes de tocar
    //    em qualquer linha local. Falha → 502, plano local inalterado.
    if (decision === "replace" && vigente?.mp_preapproval_id) {
      const cancelRes = await fetch(
        `https://api.mercadopago.com/preapproval/${vigente.mp_preapproval_id}`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${mpAccessToken}`,
            "Content-Type": "application/json",
          },
          // "cancelled" com dois L: é o valor que a API aceita.
          body: JSON.stringify({ status: MP_PREAPPROVAL_CANCEL_STATUS }),
          signal: AbortSignal.timeout(15_000),
        }
      ).catch(() => null);

      if (!cancelRes || !cancelRes.ok) {
        console.error(
          "[MP/subscribe] falha ao cancelar preapproval anterior:",
          cancelRes?.status ?? "rede",
          await cancelRes?.text().catch(() => "")
        );
        return NextResponse.json(
          {
            error:
              "Não foi possível cancelar a assinatura anterior no Mercado Pago. Nada foi alterado.",
          },
          { status: 502 }
        );
      }
    }

    // 3. Cria o preapproval (reference_id estável para reconciliação/idempotência)
    const promoMonths = plan.promo_months ?? 5;
    const now = new Date();
    const autoRecurring: Record<string, unknown> = {
      frequency: 1,
      frequency_type: "months",
      transaction_amount: offer.transactionAmount,
      currency_id: "BRL",
      start_date: now.toISOString(),
      end_date: new Date(now.getTime() + 100 * 365 * DAY_MS).toISOString(),
    };
    if (offer.freeTrialDays != null) {
      autoRecurring.trial_days = offer.freeTrialDays; // 1º mês grátis
    }

    // O MP exige HTTPS válido para back_url (recusa localhost em dev).
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
    const backUrl = siteUrl
      ? new URL("/parceiro/planos?status=success", siteUrl).toString()
      : new URL("/parceiro/planos?status=success", req.url).toString();

    const preapprovalBody = {
      reason: `Assinatura AR Consertos - ${plan.name}`,
      auto_recurring: autoRecurring,
      back_url: backUrl,
      payer_email: partnerData.email,
      reference_id: `partner:${partnerId}:premium`,
    };

    const mpRes = await fetch("https://api.mercadopago.com/preapproval", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mpAccessToken}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": `subscribe:${partnerId}`,
      },
      body: JSON.stringify(preapprovalBody),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);

    const mpData = await mpRes?.json().catch(() => ({})) ?? {};

    if (!mpRes || !mpRes.ok) {
      console.error("MP Preapproval error:", mpData);
      return NextResponse.json(
        { error: "Falha ao criar assinatura no Mercado Pago" },
        { status: 502 }
      );
    }

    const preapprovalId = mpData.id;
    const initPoint = mpData.init_point;

    // 4. Escrita local SOMENTE após sucesso remoto.
    const nowIso = now.toISOString();
    const { error: cancelPrevError } = await admin
      .from("partner_subscriptions")
      .update({
        status: "cancelled",
        cancelled_at: nowIso,
        updated_at: nowIso,
      })
      .eq("partner_id", partnerId)
      .in("status", ["pending", "active", "grace_period"]);
    if (cancelPrevError) throw cancelPrevError;

    const { data: subscription, error: subError } = await admin
      .from("partner_subscriptions")
      .insert({
        partner_id: partnerId,
        plan_id: plan.id,
        status: "pending",
        mp_status: "pending",
        mp_preapproval_id: preapprovalId,
        mp_transaction_amount: offer.transactionAmount,
        trial_ends_at: offer.freeTrialDays != null
          ? new Date(now.getTime() + offer.freeTrialDays * DAY_MS).toISOString()
          : null,
        promo_ends_at: partnerData.launch_offer_used_at == null
          ? new Date(now.getTime() + promoMonths * 30 * DAY_MS).toISOString()
          : null,
        started_at: nowIso,
        updated_at: nowIso,
      })
      .select("*")
      .single();
    if (subError) throw subError;

    return created({
      init_point: initPoint,
      preapproval_id: preapprovalId,
      subscription,
    });
  } catch (err) {
    await reportOperationalError({
      source: "payment",
      route: "/api/partner/plans/subscribe",
      error: err,
    });
    return serverError("Não foi possível iniciar a assinatura", err);
  }
}
