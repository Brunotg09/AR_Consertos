/**
 * Regras puras de cobrança e assinatura (AR Consertos).
 *
 * Fonte: docs/superpowers/specs/2026-11-30-pagamentos-regras-negocio-design.md
 * Nenhuma função toca em banco, rede ou relógio global: tudo entra como
 * parâmetro e sai como valor. Isso permite testar as regras de negócio
 * sem banco e reutilizá-las em rotas, RPCs e crons.
 */

/** Oferta vigente (trial + preço promocional de lançamento). */
export const OFFER = {
  trialDays: 30,
  promoPrice: 34.99, // R$ — mensalidade promocional
  fullPrice: 49.99, // R$ — mensalidade cheia (após a promoção)
  promoPayments: 4, // encerra após a 4ª aprovação (5ª já é preço cheio)
} as const;

/** Carência antes do downgrade por inadimplência (em dias). */
export const GRACE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export type SubStatus =
  | "pending"
  | "active"
  | "grace_period"
  | "paused"
  | "cancelled"
  | "expired";

/** Benefício vigente: Premium apenas em active/grace_period (carência mantém o acesso). */
export function benefitFor(status: SubStatus): "premium" | "basico" {
  return status === "active" || status === "grace_period" ? "premium" : "basico";
}

export type LedgerInputs = {
  approved: number; // soma dos eventos approved (cobranças aprovadas)
  reversed: number; // soma de refunded + chargeback
  total: number; // total alvo do pedido/assinatura
};

/** Saldo pago = aprovado - revertido, limitado ao intervalo [0, total]. */
export function paidBalance(l: LedgerInputs): number {
  const balance = l.approved - l.reversed;
  if (balance < 0) return 0;
  if (balance > l.total) return l.total;
  return balance;
}

export type OrderPaymentState = "pending" | "partial" | "paid" | "refunded";

/**
 * Estado de pagamento do pedido.
 * - nada pago e nenhuma reversão → pending
 * - saldo zerado depois de reembolso/chargeback → refunded
 * - saldo cobrindo o total → paid
 * - qualquer saldo intermediário → partial
 */
export function paymentStateFor(l: LedgerInputs): OrderPaymentState {
  const balance = paidBalance(l);
  if (balance <= 0) return l.reversed > 0 ? "refunded" : "pending";
  return balance >= l.total ? "paid" : "partial";
}

/** true quando a contagem atingiu promoPayments (a 5ª cobrança precisa de PUT de preço). */
export function priceTransitionDue(promoPaymentsCount: number): boolean {
  return promoPaymentsCount >= OFFER.promoPayments;
}

/**
 * Próxima contagem de cobranças promocionais: só cresce em `approved`
 * distinto; authorized/rejected/refunded e reenvios não alteram.
 * A desduplicação por id de evento fica no ledger (record_payment_event) —
 * aqui a regra é apenas "approved conta, o resto não".
 */
export function nextPromoCount(current: number, eventType: string): number {
  return eventType === "approved" ? current + 1 : current;
}

/**
 * Prazo da carência: a PRIMEIRA data-limite é preservada, mesmo que o
 * webhook de inadimplência reenvie — carência nunca prorroga.
 */
export function graceDeadline(current: Date | null, now: Date): Date {
  if (current) return current;
  return new Date(now.getTime() + GRACE_DAYS * DAY_MS);
}

/** true quando grace_ends_at já passou (downgrade devido). Exato no limite NÃO expira. */
export function graceExpired(graceEndsAt: Date | null, now: Date): boolean {
  if (!graceEndsAt) return false; // sem carência ativa, nada a vencer
  return now.getTime() > graceEndsAt.getTime();
}

/** Reembolso só é válido até o saldo pago; valor zero, negativo ou acima do saldo → erro. */
export function assertRefundAmount(amount: number, balance: number): void {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Valor de reembolso inválido");
  }
  if (amount > balance) {
    throw new Error("Reembolso maior que o saldo pago");
  }
}

/**
 * Cortesia vence SOMENTE quando existe `expires_at` (spec 8): sem data,
 * vale até ação do admin. Exatamente no limite NÃO vence (mesma semântica
 * de `graceExpired`).
 */
export function courtesyExpired(
  expiresAt: Date | string | null | undefined,
  now: Date
): boolean {
  if (!expiresAt) return false;
  const end = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  if (Number.isNaN(end.getTime())) return false; // data inválida nunca vence sozinha
  return now.getTime() > end.getTime();
}
