/**
 * Consulta de alvo de pagamento (T4/T8/T9): saldo pago e id do pagamento
 * no Mercado Pago. Usado pelo webhook, pela rota de reembolso e pelo cron.
 *
 * Saldo = soma dos eventos do ledger (approved - refunded - chargeback).
 * Sem eventos (dados antigos), cai para a coluna `amount_paid` do alvo —
 * assim o backfill divergente continua reembolsável.
 */

type AdminClient = any;

export type TargetType = "order_item" | "order" | "service_order" | "partner_subscription";

export interface LedgerBalance {
  balance: number;
  events: number;
}

/** Soma do ledger para o alvo (antes do evento atual). */
export async function readLedgerBalance(
  admin: AdminClient,
  targetType: TargetType,
  targetId: string
): Promise<LedgerBalance> {
  const { data, error } = await admin
    .from("payment_events")
    .select("event_type, amount")
    .eq("target_type", targetType)
    .eq("target_id", targetId);
  if (error) throw new Error(error.message);

  let approved = 0;
  let reversed = 0;
  let events = 0;
  for (const row of data ?? []) {
    events += 1;
    if (row.event_type === "approved") approved += Number(row.amount || 0);
    else if (row.event_type === "refunded" || row.event_type === "chargeback")
      reversed += Number(row.amount || 0);
  }
  return { balance: Math.max(approved - reversed, 0), events };
}

/** Saldo pago atual do alvo (ledger; sem eventos → coluna do alvo). */
export async function readPaidBalance(
  admin: AdminClient,
  targetType: TargetType,
  targetId: string
): Promise<number> {
  const ledger = await readLedgerBalance(admin, targetType, targetId);
  if (ledger.events > 0) return ledger.balance;

  if (targetType === "service_order") {
    const { data } = await admin
      .from("service_orders")
      .select("amount_paid")
      .eq("id", targetId)
      .maybeSingle();
    return Math.max(Number(data?.amount_paid || 0), 0);
  }
  if (targetType === "order_item") {
    const { data } = await admin
      .from("order_items")
      .select("amount_paid")
      .eq("id", Number(targetId))
      .maybeSingle();
    return Math.max(Number(data?.amount_paid || 0), 0);
  }
  if (targetType === "order") {
    const { data } = await admin
      .from("order_items")
      .select("amount_paid")
      .eq("order_id", targetId);
    const total = (data ?? []).reduce(
      (sum: number, row: { amount_paid?: number | null }) =>
        sum + Number(row.amount_paid || 0),
      0
    );
    return Math.max(total, 0);
  }
  // partner_subscription sem eventos: nada pago registrado
  return 0;
}

/**
 * Id do pagamento no MP para o alvo: intenção de checkout → ledger →
 * histórico de pagamentos (caminhos antigos da OS).
 */
export async function resolveMpPaymentId(
  admin: AdminClient,
  targetType: TargetType,
  targetId: string
): Promise<string | null> {
  const { data: intent } = await admin
    .from("payment_intents")
    .select("mp_payment_id")
    .eq("target_type", targetType)
    .eq("target_id", targetId)
    .not("mp_payment_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (intent?.mp_payment_id) return String(intent.mp_payment_id);

  const { data: event } = await admin
    .from("payment_events")
    .select("mp_payment_id")
    .eq("target_type", targetType)
    .eq("target_id", targetId)
    .eq("event_type", "approved")
    .order("occurred_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // O ledger usa 'event:<key>' como marcador quando não há id real do MP.
  if (event?.mp_payment_id && !String(event.mp_payment_id).startsWith("event:")) {
    return String(event.mp_payment_id);
  }

  if (targetType === "service_order") {
    const { data: history } = await admin
      .from("payment_history")
      .select("mp_payment_id")
      .eq("service_order_id", targetId)
      .eq("status", "approved")
      .not("mp_payment_id", "is", null)
      .order("paid_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (history?.mp_payment_id) return String(history.mp_payment_id);
  }

  return null;
}
