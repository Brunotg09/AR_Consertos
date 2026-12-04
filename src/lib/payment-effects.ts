/**
 * Efeito operacional de reversão (T8 reembolso / T9 chargeback).
 *
 * Regra (spec 4.5.6 e 4.6): só mexe em estado/estoque quando o pedido ou a
 * OS NÃO iniciou (`status` de não iniciado). Em andamento/concluído, o
 * efeito é apenas financeiro (o ledger já cuidou disso).
 *
 * Idempotência: o cancelamento dos itens é a própria trava — só os itens
 * que efetivamente passaram de `pendente` → `cancelado` devolvem estoque,
 * então um retry (ou evento duplicado) não devolve nada duas vezes.
 */

type AdminClient = any; // cliente supabase (service_role) — mesmo padrão das rotas

export type EffectTargetType = "order_item" | "order" | "service_order";

/** Status que significam "não começou" por alvo. */
export const NOT_STARTED_STATUS: Record<EffectTargetType, string> = {
  order_item: "pendente",
  order: "pendente",
  service_order: "pending",
};

export interface ReversalEffectResult {
  cancelled: boolean;
  stockRestoredItems: number;
  warning?: string;
}

async function restoreStock(
  admin: AdminClient,
  items: { product_id: number | string | null; qty: number }[]
): Promise<number> {
  const release = items.filter(
    (i) => i.product_id != null && Number.isFinite(i.qty) && i.qty > 0
  );
  if (release.length === 0) return 0;

  const { error } = await admin.rpc("release_stock", {
    items: release.map((i) => ({ product_id: Number(i.product_id), qty: i.qty })),
  });
  if (error) throw new Error(`Falha ao devolver estoque: ${error.message}`);
  return release.length;
}

/**
 * Cancela o alvo (se não iniciou) e devolve o estoque uma única vez.
 * Nunca altera saldo: isso é papel do ledger (record_payment_event).
 */
export async function applyReversalEffect(
  admin: AdminClient,
  targetType: EffectTargetType,
  targetId: string,
  reason: string
): Promise<ReversalEffectResult> {
  try {
    if (targetType === "service_order") {
      const { data: so, error } = await admin
        .from("service_orders")
        .select("id, status, partner_id")
        .eq("id", targetId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!so || so.status !== NOT_STARTED_STATUS.service_order) {
        return { cancelled: false, stockRestoredItems: 0 };
      }

      const { error: cancelError } = await admin
        .from("service_orders")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("id", targetId)
        .eq("status", NOT_STARTED_STATUS.service_order); // trava de corrida
      if (cancelError) throw new Error(cancelError.message);

      if (so.partner_id) {
        await admin.from("partner_notifications").insert({
          partner_id: so.partner_id,
          type: "service_cancelled",
          title: "Ordem de serviço cancelada",
          message: `A OS foi cancelada (${reason}).`,
          data: { service_order_id: targetId, reason },
        });
      }
      return { cancelled: true, stockRestoredItems: 0 };
    }

    if (targetType === "order_item") {
      const { data: item, error } = await admin
        .from("order_items")
        .select("id, status, item_type, product_id, quantity, order_id")
        .eq("id", Number(targetId))
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!item || item.status !== NOT_STARTED_STATUS.order_item) {
        return { cancelled: false, stockRestoredItems: 0 };
      }

      const { data: flipped, error: flipError } = await admin
        .from("order_items")
        .update({ status: "cancelado", updated_at: new Date().toISOString() })
        .eq("id", Number(targetId))
        .eq("status", NOT_STARTED_STATUS.order_item)
        .select("id, product_id, quantity");
      if (flipError) throw new Error(flipError.message);
      if (!flipped || flipped.length === 0) {
        return { cancelled: false, stockRestoredItems: 0 };
      }

      const stock = await restoreStock(
        admin,
        (item.item_type === "produto" ? flipped : []).map((r: any) => ({
          product_id: r.product_id,
          qty: Number(r.quantity || 1),
        }))
      );
      return { cancelled: true, stockRestoredItems: stock };
    }

    // targetType === "order"
    const { data: order, error: orderError } = await admin
      .from("orders")
      .select("id, status")
      .eq("id", targetId)
      .maybeSingle();
    if (orderError) throw new Error(orderError.message);
    if (!order || order.status !== NOT_STARTED_STATUS.order) {
      return { cancelled: false, stockRestoredItems: 0 };
    }

    // 1. Cancela os itens NÃO cancelados (produto e serviço) e SÓ ENTÃO
    //    devolve o estoque dos que realmente viraram cancelado.
    const { data: flippedItems, error: flipError } = await admin
      .from("order_items")
      .update({ status: "cancelado", updated_at: new Date().toISOString() })
      .eq("order_id", targetId)
      .eq("status", NOT_STARTED_STATUS.order_item)
      .select("id, item_type, product_id, quantity");
    if (flipError) throw new Error(flipError.message);

    const stock = await restoreStock(
      admin,
      (flippedItems ?? [])
        .filter((r: any) => r.item_type === "produto")
        .map((r: any) => ({
          product_id: r.product_id,
          qty: Number(r.quantity || 1),
        }))
    );

    // 2. Cancela o pedido por último (itens já consistentes).
    const { error: cancelError } = await admin
      .from("orders")
      .update({ status: "cancelado", updated_at: new Date().toISOString() })
      .eq("id", targetId)
      .eq("status", NOT_STARTED_STATUS.order);
    if (cancelError) throw new Error(cancelError.message);

    return { cancelled: true, stockRestoredItems: stock };
  } catch (err) {
    // O efeito é secundário ao lançamento no ledger: informa em vez de
    // mascarar o resultado financeiro (o admin corrige estoque manualmente).
    return {
      cancelled: false,
      stockRestoredItems: 0,
      warning: err instanceof Error ? err.message : String(err),
    };
  }
}
