import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { getPartnerId, ok, serverError } from "@/lib/partner-api-helpers";
import {
  decideSubscriptionCancellation,
  MP_PREAPPROVAL_CANCEL_STATUS,
} from "@/lib/subscription-cancel";

/**
 * POST /api/partner/plans/cancel
 * Cancela a assinatura Premium ativa do parceiro.
 * - Chama MP para cancelar preapproval (se mp_preapproval_id existir)
 * - Atualiza subscription para 'cancelled'
 * - Cria/garante assinatura Básica ativa
 * - Webhook MP confirmará o cancelamento
 */
export async function POST(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    // Busca assinatura ativa
    const { data: subscription, error: subError } = await admin
      .from("partner_subscriptions")
      .select("*")
      .eq("partner_id", partnerId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (subError) throw subError;
    if (!subscription) {
      return ok({ message: "Nenhuma assinatura ativa para cancelar" });
    }

    // Se tem preapproval_id, cancela no Mercado Pago ANTES do banco.
    //
    // Antes: a resposta do MP nem era lida (`await fetch` sem checar
    // `res.ok`) e erro de rede era engolido. Resultado: a assinatura
    // ficava "cancelled" no sistema e o MP continuava cobrando.
    if (subscription.mp_preapproval_id) {
      const mpAccessToken = process.env.MP_ACCESS_TOKEN;
      if (!mpAccessToken) {
        return serverError("Mercado Pago não configurado");
      }

      let mpRes: Response;
      try {
        mpRes = await fetch(
          `https://api.mercadopago.com/preapproval/${subscription.mp_preapproval_id}`,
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
        );
      } catch (e) {
        return serverError(
          "Não foi possível contatar o Mercado Pago. Nada foi alterado.",
          e
        );
      }

      const decision = decideSubscriptionCancellation({
        hasPreapproval: true,
        mpOk: mpRes.ok,
      });

      if (!decision.cancel) {
        console.error(
          "[plans/cancel] MP recusou o cancelamento:",
          mpRes.status,
          await mpRes.text().catch(() => "")
        );
        return NextResponse.json(
          { error: decision.reason },
          { status: decision.status ?? 502 }
        );
      }
    }

    // Cancela localmente
    await admin
      .from("partner_subscriptions")
      .update({ status: "cancelled", cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", subscription.id);

    // Garante Básico ativo
    const { data: basico } = await admin
      .from("partner_plans")
      .select("id")
      .eq("slug", "basico")
      .eq("is_active", true)
      .maybeSingle();

    if (basico) {
      await admin.from("partner_subscriptions").insert({
        partner_id: partnerId,
        plan_id: basico.id,
        status: "active",
        started_at: new Date().toISOString(),
      });
    }

    // Notificação
    await admin.from("partner_notifications").insert({
      partner_id: partnerId,
      type: "plan_downgraded",
      title: "Assinatura cancelada",
      message: "Sua assinatura Premium foi cancelada. Você voltou para o plano Básico.",
      data: { cancelled_subscription_id: subscription.id },
    });

    return ok({ success: true, message: "Assinatura cancelada. Você voltou para o plano Básico." });
  } catch (err) {
    return serverError("Não foi possível cancelar a assinatura", err);
  }
}