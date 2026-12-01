import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { getPartnerId, created, badRequest, serverError, ok } from "@/lib/partner-api-helpers";

/**
 * POST /api/partner/plans/subscribe
 * Inicia assinatura Premium via Mercado Pago Preapproval.
 * Body: { plan_slug: "premium" }
 * Retorna: { init_point, preapproval_id }
 *
 * Fluxo:
 * 1. Valida plano Premium ativo
 * 2. Cancela assinatura ativa atual (se houver)
 * 3. Chama MP /preapproval para criar plano
 * 4. Salva subscription com status='pending' + mp_preapproval_id
 * 5. Retorna init_point para o front redirecionar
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

    // Cancela assinatura ativa atual
    await admin
      .from("partner_subscriptions")
      .update({ status: "cancelled", cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("partner_id", partnerId)
      .eq("status", "active");

    // Chama Mercado Pago Preapproval
    const mpAccessToken = process.env.MP_ACCESS_TOKEN;
    if (!mpAccessToken) {
      return serverError("Mercado Pago não configurado no servidor");
    }

    const promoMonths = plan.promo_months ?? 5;
    const promoPrice = plan.promo_price ?? 34.99;
    const normalPrice = plan.price_monthly ?? 49.99;

    // Busca email do parceiro antes
    const { data: partnerData } = await admin
      .from("partners")
      .select("email")
      .eq("id", partnerId)
      .single();

    // O MP exige HTTPS válido para back_url (recusa localhost em dev).
    // Usa NEXT_PUBLIC_SITE_URL em produção; em dev usa req.url como fallback.
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
    const backUrl = siteUrl
      ? new URL("/parceiro/planos?status=success", siteUrl).toString()
      : new URL("/parceiro/planos?status=success", req.url).toString();

    // DEBUG: log para diagnosticar
    if (process.env.NODE_ENV !== "production") {
      console.log("[MP/subscribe] back_url construída:", {
        reqUrl: req.url,
        backUrl,
      });
    }

    const preapprovalBody = {
      reason: `Assinatura AR Consertos - ${plan.name}`,
      auto_recurring: {
        frequency: 1,
        frequency_type: "months",
        transaction_amount: promoPrice,
        currency_id: "BRL",
        trial_days: 30, // 1º mês grátis
        start_date: new Date().toISOString(),
        end_date: new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000).toISOString(),
      },
      back_url: backUrl,
      payer_email: partnerData?.email,
    };

    const mpRes = await fetch("https://api.mercadopago.com/preapproval", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${mpAccessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(preapprovalBody),
    });

    const mpData = await mpRes.json().catch(() => ({}));

    if (!mpRes.ok) {
      console.error("MP Preapproval error:", mpData);
      return serverError("Falha ao criar assinatura no Mercado Pago");
    }

    const preapprovalId = mpData.id;
    const initPoint = mpData.init_point;

    // Salva subscription pendente
    const { data: subscription, error: subError } = await admin
      .from("partner_subscriptions")
      .insert({
        partner_id: partnerId,
        plan_id: plan.id,
        status: "pending",
        mp_preapproval_id: preapprovalId,
        promo_ends_at: new Date(Date.now() + promoMonths * 30 * 24 * 60 * 60 * 1000).toISOString(), // estimativa
        started_at: new Date().toISOString(),
      })
      .select("*")
      .single();

    if (subError) throw subError;

    return created({ init_point: initPoint, preapproval_id: preapprovalId, subscription });
  } catch (err) {
    return serverError("Não foi possível iniciar a assinatura", err);
  }
}