/**
 * Cancelamento de assinatura (preapproval) no Mercado Pago.
 *
 * A grafia é "cancelled" (dois L), com L duplo: é o valor que a API de
 * assinaturas do MP aceita e devolve — o webhook do projeto trata
 * `p_status = 'cancelled'`. Escrever "canceled" (um L) faria o PUT ser
 * rejeitado e a cobrança continuaria ativa.
 */
export const MP_PREAPPROVAL_CANCEL_STATUS = "cancelled";

export interface CancelDecisionInput {
  /** A assinatura tem preapproval vinculado no MP? */
  hasPreapproval: boolean;
  /** O PUT de cancelamento respondeu 2xx? */
  mpOk: boolean;
}

export interface CancelDecision {
  /** Pode aplicar o cancelamento no banco local? */
  cancel: boolean;
  /** HTTP status a devolver quando não pode. */
  status?: number;
  reason?: string;
}

/**
 * Só cancela localmente depois de o MP confirmar.
 *
 * Antes a rota ignorava `mpRes.ok` (e engolia erro de rede): a
 * assinatura era marcada como cancelada no sistema, mas o Mercado Pago
 * seguia cobrando o cliente todo mês.
 */
export function decideSubscriptionCancellation(
  input: CancelDecisionInput
): CancelDecision {
  // Sem preapproval não há nada a cancelar remotamente.
  if (!input.hasPreapproval) return { cancel: true };

  if (input.mpOk) return { cancel: true };

  return {
    cancel: false,
    status: 502,
    reason:
      "Não foi possível cancelar a cobrança no Mercado Pago. Nada foi alterado; tente novamente.",
  };
}

/** Assinatura já está inativa? (cancelamento é idempotente.) */
export function isSubscriptionInactive(status: string | null | undefined): boolean {
  const s = (status ?? "").toLowerCase();
  return s === "cancelled" || s === "canceled" || s === "expired" || s === "paused";
}
