import { OFFER } from "@/lib/billing-rules";

/**
 * Oferta de lançamento do preapproval (T5) — regras puras.
 *
 * Fonte: spec 4.1 (elegível) e 4.2 (inelegível). Nada de rede, banco ou
 * relógio: elegibilidade e preços entram como parâmetro.
 */

export interface PreapprovalOfferInput {
  /** true quando o parceiro ainda NÃO usou a oferta (!partners.launch_offer_used_at) */
  eligible: boolean;
  normalPrice: number; // 49.99
  promoPrice: number; // 34.99
}

export interface PreapprovalOffer {
  transactionAmount: number;
  freeTrialDays: number | null;
}

/**
 * Elegível: R$ 34,99 + 30 dias grátis.
 * Inelegível: nasce no preço cheio e sem trial (spec 4.2).
 */
export function buildPreapprovalOffer(input: PreapprovalOfferInput): PreapprovalOffer {
  if (!input.eligible) {
    return { transactionAmount: input.normalPrice, freeTrialDays: null };
  }
  return { transactionAmount: input.promoPrice, freeTrialDays: OFFER.trialDays };
}

export type SubscribeDecision = "new" | "replace" | "conflict";

/**
 * O que fazer com a assinatura vigente (índice parcial da T2 garante
 * no máximo UMA vigente por parceiro):
 *
 * - sem vigente → nova assinatura;
 * - `pending` (checkout abandonado) → substitui: cancela o preapproval
 *   anterior NO MP primeiro e só então grava local;
 * - `active`/`grace_period` → conflito: já existe recorrência em andamento,
 *   quem assina de novo é cobrado duas vezes.
 */
export function decideSubscribe(
  vigente: { status: string; mp_preapproval_id?: string | null } | null | undefined
): SubscribeDecision {
  if (!vigente) return "new";
  if (vigente.status === "pending") return "replace";
  if (vigente.status === "active" || vigente.status === "grace_period") return "conflict";
  // estados históricos (cancelled/paused/expired) não são vigentes
  return "new";
}
