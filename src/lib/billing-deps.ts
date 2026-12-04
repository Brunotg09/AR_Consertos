import { pausePreapproval, updatePreapprovalPrice } from "@/lib/mercadopago";
import type { LifecycleDeps, SubscriptionSnapshot } from "@/lib/subscription-lifecycle";

/**
 * Liga as transições puras (subscription-lifecycle) ao cliente Supabase e
 * ao Mercado Pago. Usado pelo webhook (T6/T9), pelo promo-transition e pelo
 * cron diário (T11) — mesma implementação, mesma semântica.
 *
 * `alertAdmin` registra em log estruturado (Vercel): é o canal de alerta
 * de falhas remotas pendentes (T7/T9), sem PII.
 */

type AdminClient = any;

export function makeLifecycleDeps(admin: AdminClient): LifecycleDeps {
  return {
    updatePrice: (preapprovalId, amount, idempotencyKey) =>
      updatePreapprovalPrice(preapprovalId, amount, idempotencyKey),
    pauseRemote: (preapprovalId, idempotencyKey) =>
      pausePreapproval(preapprovalId, idempotencyKey),
    updateSubscription: async (id, patch) => {
      const { error } = await admin
        .from("partner_subscriptions")
        .update(patch)
        .eq("id", id);
      if (error) throw new Error(error.message);
    },
    alertAdmin: async (message, context) => {
      console.error("[billing/alert]", message, JSON.stringify(context ?? {}));
    },
    notifyPartner: async (partnerId, type, title, message, data) => {
      if (!partnerId) return;
      const { error } = await admin.from("partner_notifications").insert({
        partner_id: partnerId,
        type,
        title,
        message,
        data: data ?? {},
      });
      if (error) console.warn("[billing] falha ao notificar parceiro:", error.message);
    },
  };
}

export const SUBSCRIPTION_COLUMNS =
  "id, partner_id, plan_id, status, mp_preapproval_id, promo_payments_count, " +
  "price_transition_pending, mp_transaction_amount, grace_ends_at, expires_at";

export async function loadSubscription(
  admin: AdminClient,
  id: string
): Promise<SubscriptionSnapshot | null> {
  const { data, error } = await admin
    .from("partner_subscriptions")
    .select(SUBSCRIPTION_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as SubscriptionSnapshot) ?? null;
}

/** Preço cheio do plano da assinatura (fallback no preço da oferta, T1). */
export async function readFullPrice(
  admin: AdminClient,
  planId: string | null | undefined,
  fallback: number
): Promise<number> {
  if (!planId) return fallback;
  const { data } = await admin
    .from("partner_plans")
    .select("price_monthly")
    .eq("id", planId)
    .maybeSingle();
  const price = Number(data?.price_monthly ?? 0);
  return price > 0 ? price : fallback;
}
