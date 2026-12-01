import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin, ok, serverError } from "@/lib/partner-api-helpers";
import {
  decideSubscriptionCancellation,
  MP_PREAPPROVAL_CANCEL_STATUS,
} from "@/lib/subscription-cancel";

/**
 * POST /api/admin/partners/[id]/plan/cancel
 * Admin cancela assinatura do parceiro (volta para Básico).
 *
 * Ordem obrigatória: cancela a cobrança no Mercado Pago e SÓ DEPOIS
 * aplica o cancelamento local. Antes a rota chamava apenas a RPC local —
 * a assinatura ficava cancelada no sistema e o MP seguia cobrando.
 *
 * A RPC local usa a sessão do admin (e não service_role): ela valida
 * public.is_admin() via auth.uid(), inexistente na service key.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;

    const admin = createAdminSupabase();
    if (!admin) return serverError("Serviço indisponível");

    const { data: subscription, error: subError } = await admin
      .from("partner_subscriptions")
      .select("id, mp_preapproval_id, status")
      .eq("partner_id", params.id)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (subError) throw subError;

    if (subscription?.mp_preapproval_id) {
      const mpAccessToken = process.env.MP_ACCESS_TOKEN;
      if (!mpAccessToken) return serverError("Mercado Pago não configurado");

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
          "[admin/plan/cancel] MP recusou o cancelamento:",
          mpRes.status,
          await mpRes.text().catch(() => "")
        );
        return NextResponse.json(
          { error: decision.reason },
          { status: decision.status ?? 502 }
        );
      }
    }

    const supabase = createServerSupabase();

    const { data, error } = await supabase.rpc("admin_cancel_partner_subscription", {
      p_partner_id: params.id,
    });

    if (error) throw error;

    return ok({ success: data, message: "Assinatura cancelada. Parceiro voltou para o plano Básico." });
  } catch (err) {
    return serverError("Não foi possível cancelar a assinatura", err);
  }
}