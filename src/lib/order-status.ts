/**
 * Regras de status de pagamento entre OS e item de pedido.
 *
 * As duas tabelas têm CHECKs em idiomas DIFERENTES e isso já causou
 * escrita inválida na sincronização:
 *   service_orders.payment_status -> pending | partial | paid | refunded
 *   order_items.payment_status    -> pendente | pago_parcial | pago | cancelado
 *
 * Funções puras, sem I/O.
 */

export type ServicePaymentStatus = "pending" | "partial" | "paid" | "refunded";
export type ItemPaymentStatus =
  | "pendente"
  | "pago_parcial"
  | "pago"
  | "cancelado";

/**
 * Status de pagamento quitado — aceita os dois idiomas.
 * A UI de Pedidos exibe tanto itens sem OS (`order_items` → "pago")
 * quanto itens com OS (`service_orders` → "paid"); comparar só com um
 * dos valores deixava item pago aparecendo como "Pendente".
 */
export function isPaymentStatusPaid(
  status: string | null | undefined
): boolean {
  return status === "paid" || status === "pago";
}

/** Status de pagamento parcial — aceita os dois idiomas. */
export function isPaymentStatusPartial(
  status: string | null | undefined
): boolean {
  return status === "partial" || status === "pago_parcial";
}

/** Converte o status da OS (inglês) para o do item (português). */
export function mapServiceStatusToItemStatus(
  status: string | null | undefined
): ItemPaymentStatus {
  switch (status) {
    case "paid":
      return "pago";
    case "partial":
      return "pago_parcial";
    case "refunded":
      return "cancelado";
    case "pending":
    default:
      return "pendente";
  }
}

/** Converte no sentido inverso (item → OS). */
export function mapItemStatusToServiceStatus(
  status: string | null | undefined
): ServicePaymentStatus {
  switch (status) {
    case "pago":
      return "paid";
    case "pago_parcial":
      return "partial";
    case "cancelado":
      return "refunded";
    default:
      return "pending";
  }
}

export interface OrderItemPaymentLike {
  item_type?: string | null;
  payment_status?: string | null;
  status?: string | null;
  amount_paid?: number | null;
  price?: number | null;
  quantity?: number | null;
}

/** Valor total do item (preço × quantidade), nunca negativo. */
export function getItemTotal(item: OrderItemPaymentLike): number {
  const price = Number(item.price ?? 0);
  const qty = Number(item.quantity ?? 1);
  return Math.max(0, price * (Number.isFinite(qty) && qty > 0 ? qty : 1));
}

/**
 * Restante a pagar do item, descontando o que JÁ foi pago.
 * Essencial para pagamentos parciais: distribuir o valor integral de
 * novo duplicaria o crédito.
 */
export function getItemRemaining(item: OrderItemPaymentLike): number {
  return Math.max(0, getItemTotal(item) - Number(item.amount_paid ?? 0));
}

/** Soma do restante de todos os itens (inclui parciais). */
export function getRemainingOrderTotal(
  items: readonly OrderItemPaymentLike[]
): number {
  return items.reduce((sum, item) => sum + getItemRemaining(item), 0);
}

/** Item de produto quitado? (pago, ou já concluído/entregue.) */
export function isProductItemSettled(item: OrderItemPaymentLike): boolean {
  if (item.payment_status === "pago") return true;
  return item.status === "concluido" || item.status === "entregue";
}

/**
 * O pedido pode ser concluído?
 * Regra: nenhum item de produto pendente de pagamento.
 */
export function canCompleteOrder(
  items: readonly OrderItemPaymentLike[]
): boolean {
  return !items.some(
    (item) => item.item_type === "produto" && !isProductItemSettled(item)
  );
}

/** Ainda há algo a cobrar no pedido? */
export function isOrderPayable(
  items: readonly OrderItemPaymentLike[]
): boolean {
  return getRemainingOrderTotal(items) > 0;
}

/** Resultado efetivo de uma tentativa de cobrança. */
export type PaymentOutcome = "approved" | "pending" | "rejected";

const REJECTED_STATUSES = new Set([
  "rejected",
  "cancelled",
  "canceled",
  "refunded",
  "charged_back",
]);

/**
 * Interpreta a resposta do gateway.
 *
 * `res.ok` (HTTP 2xx) NÃO significa pagamento aprovado: o Mercado Pago
 * devolve 201 com `status: "pending"`/`"in_process"` para análise de
 * risco e PIX aguardando. Só `approved` pode ser exibido como aprovado.
 */
export function resolvePaymentOutcome(input: {
  httpOk: boolean;
  status?: string | null;
}): PaymentOutcome {
  if (!input.httpOk) return "rejected";

  const status = (input.status ?? "").toLowerCase().trim();
  if (status === "approved") return "approved";
  if (REJECTED_STATUSES.has(status)) return "rejected";

  // pending, in_process, authorized, in_mediation, vazio...
  return "pending";
}
