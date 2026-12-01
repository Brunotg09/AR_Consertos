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
