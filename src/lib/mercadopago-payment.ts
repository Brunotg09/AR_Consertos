/**
 * Criação de cobrança no Mercado Pago com fallback de split.
 *
 * Somente servidor (a rota /pay injeta o `fetch`).
 */

export interface GatewayResponse {
  ok: boolean;
  status: number;
  body: any;
}

export type CreatePaymentImpl = (
  payload: Record<string, unknown>,
  idempotencyKey: string
) => Promise<GatewayResponse>;

export interface CreatePaymentResult {
  ok: boolean;
  /** HTTP status da tentativa que define a resposta ao cliente. */
  status: number;
  payment: any;
  usedFallback: boolean;
}

/**
 * Tenta com split; se falhar, tenta SEM split **com a mesma chave**.
 *
 * Por que a mesma chave: se a primeira tentativa chegou a criar a
 * cobrança mas a resposta veio como erro (timeout, receiver inválido),
 * uma chave nova criaria uma SEGUNDA cobrança. Com a mesma chave o MP
 * devolve a cobrança original em vez de cobrar de novo.
 *
 * Efeito colateral aceito: se o MP rejeitar a segunda chamada por
 * payload diferente, devolvemos o erro original — preferível a cobrar
 * em dobro.
 */
export async function createPaymentWithSplitFallback(input: {
  payload: Record<string, unknown>;
  idempotencyKey: string;
  createImpl: CreatePaymentImpl;
}): Promise<CreatePaymentResult> {
  const { payload, idempotencyKey, createImpl } = input;

  const first = await createImpl(payload, idempotencyKey);
  if (first.ok) {
    return {
      ok: true,
      status: first.status,
      payment: first.body,
      usedFallback: false,
    };
  }

  if (!payload.split) {
    return {
      ok: false,
      status: first.status,
      payment: first.body,
      usedFallback: false,
    };
  }

  const fallbackPayload = { ...payload };
  delete fallbackPayload.split;

  const second = await createImpl(fallbackPayload, idempotencyKey);

  return {
    ok: second.ok,
    // Se o fallback também falhou, o erro útil é o da PRIMEIRA tentativa
    // (explica por que o split foi recusado).
    status: second.ok ? second.status : first.status,
    payment: second.ok ? second.body : first.body,
    usedFallback: true,
  };
}

/**
 * Preço efetivo do produto: preço base menos o desconto cadastrado
 * (`products.discount_percentage`) — o MESMO preço exibido e pago na vitrine.
 *
 * Totais autoritativos (checkout, histórico, /api/mercadopago/pay e o trigger
 * `enforce_authoritative_order_item_price`) DEVEM usar este valor. Usar o
 * `products.price` cru cobrava a mais em produto com desconto (bug real de
 * 30/12: R$ 68 com 8% off × 2 → pedido R$ 125,12, cobrança R$ 136,00).
 */
export function effectiveProductPrice(
  price: number,
  discountPercentage?: number | null
): number {
  const base = Number(price) || 0;
  const disc = Number(discountPercentage) || 0;
  if (!(disc > 0)) return Math.round(base * 100) / 100;
  return Math.round(base * (1 - disc / 100) * 100) / 100;
}

export interface ProductItemLike {
  item_id?: string | number | null;
  quantity?: number | null;
  amount_paid?: number | null;
  payment_status?: string | null;
}

export interface ProductTotals {
  total: number;
  paid: number;
  remaining: number;
}

/**
 * Totais do pedido de produto com preço AUTORITATIVO (products.price).
 *
 * O pago é calculado por `amount_paid`, NÃO por `payment_status = 'pago'`.
 * Um item `pago_parcial` já tem parte quitada: somar apenas os "pago"
 * fazia o restante sair maior que o real e o cliente era cobrado de novo
 * pelo que já tinha pago.
 */
export function getAuthoritativeProductTotals(
  items: readonly ProductItemLike[],
  priceById: ReadonlyMap<number, number>
): ProductTotals {
  let total = 0;
  let paid = 0;

  for (const item of items) {
    const price = priceById.get(Number(item.item_id)) ?? 0;
    const quantity = Number(item.quantity ?? 0);
    const itemTotal = price * (Number.isFinite(quantity) ? quantity : 0);

    total += itemTotal;

    const alreadyPaid = Math.max(0, Number(item.amount_paid ?? 0));
    paid += Math.min(alreadyPaid, itemTotal);
  }

  return {
    total,
    paid,
    remaining: Math.round((total - paid) * 100) / 100,
  };
}

/**
 * E-mail do pagador enviado ao Mercado Pago.
 *
 * Regra descoberta empiricamente (30/12 — erro MP 2034 "Invalid users
 * involved"): em conta REAL com credencial `TEST-`, o MP RECUSA pagador
 * `@testuser.com` (400). E-mail normal funciona — inclusive o do próprio
 * vendedor (testado: PIX de diagnóstico criado e cancelado com sucesso).
 * O `@testuser.com` só seria exigido numa conta de vendedor de teste
 * ("Contas de teste", credenciais `APP_USR-`), o que NÃO é o caso deste
 * projeto.
 *
 * Portanto: usa o e-mail do usuário logado; se ausente (ou se for
 * `@testuser.com`, que o MP rejeitaria), cai no e-mail institucional.
 */
export function resolveMercadoPagoPayerEmail(
  userEmail: string | null | undefined
): string {
  const email = (userEmail || "").trim();
  if (!email || /@testuser\.com$/i.test(email)) {
    return "pagamento@arconsertos.com.br";
  }
  return email;
}
