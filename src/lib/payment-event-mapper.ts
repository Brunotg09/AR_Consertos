/**
 * Mapper puro do webhook do Mercado Pago para o ledger (T4).
 *
 * Nenhuma função faz rede ou banco: recebem o recurso consultado no MP e
 * devolvem o tipo de evento, a chave de idempotência e o valor a reverter.
 * O route handler usa essas decisões para chamar record_payment_event.
 */

export type PaymentEventType = "approved" | "rejected" | "refunded" | "chargeback";

export interface AmountInfo {
  /** total já reembolsado informado pelo MP (refunds/refunds_amount) */
  refundedAmount?: number | null;
}

/**
 * Normaliza o status do MP para o tipo de evento do ledger.
 * Devolve null para o que é irrelevante (pending, in_process, authorized,
 * cancelled etc.) — nada disso pode alterar saldo.
 */
export function mapPaymentStatus(status: string, amountInfo?: AmountInfo): PaymentEventType | null {
  const s = (status || "").trim().toLowerCase();

  switch (s) {
    case "approved":
      return "approved";
    case "rejected":
      return "rejected";
    case "refunded":
      return "refunded";
    case "partially_refunded":
      // Só há evento se algo foi de fato reembolsado.
      if (amountInfo && amountInfo.refundedAmount === 0) return null;
      return "refunded";
    case "charged_back":
    case "chargeback":
      return "chargeback";
    default:
      return null;
  }
}

export interface ExternalEventKeyInput {
  notificationId?: string | null;
  resourceId: string;
  topic: string;
  action?: string | null;
  status?: string | null;
  amount?: number | null;
  dateLastUpdated?: string | null;
}

/**
 * Chave de idempotência do evento.
 *
 * Com notification id (caminho normal do MP), ela é a ÚNICA fonte da chave:
 * um reenvio do mesmo aviso — mesmo com date_last_updated diferente no
 * recurso — produz a MESMA chave e não incrementa promoção nem saldo.
 *
 * Sem notification id, cai no fingerprint canônico do recurso
 * (id, topic, action, status, amount, date_last_updated).
 */
export function buildExternalEventKey(input: ExternalEventKeyInput): string {
  if (input.notificationId) {
    return `mp:notification:${input.notificationId}`;
  }

  const parts = [
    input.resourceId,
    input.topic,
    input.action ?? "",
    input.status ?? "",
    input.amount == null ? "" : String(input.amount),
    input.dateLastUpdated ?? "",
  ];
  return `mp:event:${parts.join("|")}`;
}

/**
 * Valor a reverter em chargeback.
 * Com valor informado, usa-o (limitado ao saldo restante); sem valor,
 * reverte o saldo restante e sinaliza revisão manual.
 */
export function resolveReversalAmount(
  reported: number | null,
  remainingBalance: number
): { amount: number; needsReview: boolean } {
  const remaining = Math.max(remainingBalance, 0);

  if (reported != null && reported > 0) {
    return { amount: Math.min(reported, remaining), needsReview: false };
  }

  return { amount: remaining, needsReview: true };
}

/**
 * Whitelist de campos seguros do recurso do MP.
 * O ledger guarda só isto: nada de pagador (PII), cartão, token ou
 * credenciais que venham no payload bruto.
 */
export function sanitizePaymentPayload(
  payment: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  const p = payment ?? {};
  const out: Record<string, unknown> = { source: "mercadopago" };

  const allowed = [
    "id",
    "status",
    "status_detail",
    "transaction_amount",
    "currency_id",
    "date_created",
    "date_approved",
    "date_last_updated",
    "payment_method_id",
    "payment_type_id",
    "external_reference",
    "preapproval_id",
    "metadata",
  ];

  for (const key of allowed) {
    if (p[key] !== undefined) out[key] = p[key];
  }
  return out;
}
