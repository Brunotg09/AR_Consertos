const fs = require("fs");
const path = require("path");
const env = {};
for (const line of fs
  .readFileSync(path.join(__dirname, "..", "..", ".env"), "utf8")
  .split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim().replace(/^"/, "").replace(/"$/, "");
}
const { createClient } = require("@supabase/supabase-js");
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

(async () => {
  // 1. Corrigir order_items onde a OS está completed
  const { data: soCompleted } = await sb
    .from("service_orders")
    .select("id, order_item_id, completed_at, status")
    .eq("status", "completed");

  console.log("OSs concluídas:", soCompleted?.length);

  for (const so of soCompleted || []) {
    if (so.order_item_id) {
      const { error } = await sb
        .from("order_items")
        .update({
          status: "concluido",
          completed_at: so.completed_at,
        })
        .eq("id", so.order_item_id);

      if (error) {
        console.error("Erro ao atualizar order_item", so.order_item_id, error);
      } else {
        console.log("Atualizado order_item", so.order_item_id, "→ concluido");
      }
    }
  }

  // 2. Corrigir orders onde todos os itens estão concluidos
  const { data: ordersToFix } = await sb
    .from("orders")
    .select("id, status")
    .neq("status", "concluido");

  for (const order of ordersToFix || []) {
    // Verifica se todos os itens de serviço estão concluidos
    const { data: servItems } = await sb
      .from("order_items")
      .select("status")
      .eq("order_id", order.id)
      .eq("item_type", "servico");

    const allServConcluded = (servItems || []).every(i => i.status === "concluido");

    // Verifica produtos
    const { data: prodItems } = await sb
      .from("order_items")
      .select("payment_status, status")
      .eq("order_id", order.id)
      .eq("item_type", "produto");

    const allProdDone = (prodItems || []).every(i =>
      i.payment_status === "pago" || i.status === "concluido" || i.status === "entregue"
    );

    if (allServConcluded && allProdDone && order.status !== "concluido") {
      const { error } = await sb
        .from("orders")
        .update({ status: "concluido", updated_at: new Date().toISOString() })
        .eq("id", order.id);

      if (error) {
        console.error("Erro ao atualizar order", order.id, error);
      } else {
        console.log("Order", order.id, "→ concluido");
      }
    }
  }

  console.log("Concluído!");
})();