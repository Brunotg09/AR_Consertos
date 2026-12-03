import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin, ok } from "@/lib/partner-api-helpers";
import { createRefund } from "@/lib/mercadopago";
import { executeRefund, type RefundTarget } from "@/lib/refund-payment";
import {
  readPaidBalance,
  resolveMpPaymentId,
} from "@/lib/payment-targets";
import { applyReversalEffect } from "@/lib/payment-effects";
import { reportOperationalError } from "@/lib/system-event-store";

/**
 * POST /api/admin/payments/refund
 * Body: { target_type, target_id, amount, reason, client_refund_id }
 *
 * T8 — reembolso administrativo remote-first (spec 4.5):
 *  - admin-only (requireAdmin) + ledger via service_role;
 *  - MP primeiro: falha ⇒ NENHUMA escrita local (502);
 *  - sucesso ⇒ record_payment_event('refunded', refund_id, ator, motivo);
 *  - efeito operacional (cancela/estoque) só se o pedido/OS não iniciou;
 *  - `client_refund_id` (uuid) torna o duplo clique idempotente.
 */
export async function POST(req: NextRequest) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;
    if (!isAdmin) {
      return Response.json({ error: "Apenas administradores" }, { status: 403 });
    }

    const admin = createAdminSupabase();
    if (!admin) {
      return Response.json({ error: "Serviço indisponível" }, { status: 500 });
    }

    const body = (await req.json().catch(() => null)) as {
      target_type?: unknown;
      target_id?: unknown;
      amount?: unknown;
      reason?: unknown;
      client_refund_id?: unknown;
      actor?: unknown;
    } | null;

    const outcome = await executeRefund(
      {
        targetType: String(body?.target_type ?? "") as RefundTarget,
        targetId: String(body?.target_id ?? ""),
        amount: Number(body?.amount),
        reason: String(body?.reason ?? ""),
        clientRefundId: String(body?.client_refund_id ?? ""),
        actor: typeof body?.actor === "string" ? body.actor : null,
      },
      {
        getBalance: (targetType, targetId) => readPaidBalance(admin, targetType, targetId),
        getMpPaymentId: (targetType, targetId) =>
          resolveMpPaymentId(admin, targetType, targetId),
        createRefund: (paymentId, amount, idempotencyKey) =>
          createRefund(paymentId, amount, idempotencyKey),
        recordEvent: async ({
          mpPaymentId,
          refundId,
          amount,
          targetType,
          targetId,
          externalEventKey,
          reason,
          actor,
          clientRefundId,
        }) => {
          const { error } = await admin.rpc("record_payment_event", {
            p_provider: "mercadopago",
            p_mp_payment_id: mpPaymentId,
            p_event_type: "refunded",
            p_target_type: targetType,
            p_target_id: targetId,
            p_amount: amount,
            p_external_event_key: externalEventKey,
            p_refund_id: refundId,
            p_payload: {
              source: "admin_refund",
              reason,
              actor,
              client_refund_id: clientRefundId,
            },
          });
          if (error) throw new Error(error.message);
        },
        applyEffect: (targetType, targetId, reason) =>
          applyReversalEffect(
            admin,
            targetType as "order" | "order_item" | "service_order",
            targetId,
            reason
          ),
      }
    );

    if (outcome.status !== 200) {
      return Response.json(outcome.body, { status: outcome.status });
    }
    return ok(outcome.body);
  } catch (err) {
    console.error("[admin/refund] erro inesperado:", err);
    await reportOperationalError({
      source: "payment",
      route: "/api/admin/payments/refund",
      error: err,
      severity: "critical",
    });
    return Response.json(
      { error: "Não foi possível processar o reembolso" },
      { status: 500 }
    );
  }
}
