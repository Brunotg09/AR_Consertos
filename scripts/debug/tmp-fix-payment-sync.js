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

// Mapeia status de pagamento do service_orders (inglês) para order_items (português)
const mapPaymentStatus = (status) => {
  switch (status) {
    case 'paid': return 'pago';
    case 'partial': return 'pago_parcial';
    case 'pending': return 'pendente';
    case 'refunded': return 'cancelado';
    default: return status;
  }
};

(async () => {
  const { data: soDone, error: soErr } = await sb
    .from("service_orders")
    .select("id, order_item_id, status, completed_at, payment_status, amount_paid, payment_method, remaining_amount")
    .eq("status", "completed");

  if (soErr) throw soErr;
  console.log("OSs concluídas:", soDone.length);

  for (const so of soDone) {
    if (!so.order_item_id) continue;

    const { error } = await sb
      .from("order_items")
      .update({
        status: "concluido",
        completed_at: so.completed_at,
        payment_status: mapPaymentStatus(so.payment_status),
        amount_paid: so.amount_paid,
        payment_method: so.payment_method,
      })
      .eq("id", so.order_item_id);

    if (error) {
      console.error(`Erro ao atualizar order_item ${so.order_item_id}:`, error.message);
    } else {
      console.log(`✓ order_item ${so.order_item_id} atualizado:`, {
        status: "concluido",
        payment_status: mapPaymentStatus(so.payment_status),
        amount_paid: so.amount_paid,
        payment_method: so.payment_method,
      });
    }
  }

  // Atualiza orders onde todos itens concluídos
  const { data: ordersToCheck } = await sb
    .from("orders")
    .select("id")
    .neq("status", "concluido");

  for (const order of ordersToCheck || []) {
    const { data: items } = await sb
      .from("order_items")
      .select("item_type, status, payment_status")
      .eq("order_id", order.id);

    const allItemsDone = items?.every(i => 
      i.item_type === "servico" ? i.status === "concluido" : 
        i.payment_status === "pago" || i.status === "concluido" || i.status === "entregue"
    ) ?? false;

    if (allItemsDone) {
      await sb
        .from("orders")
        .update({ status: "concluido", updated_at: new Date().toISOString() })
        .eq("id", order.id);
      console.log(`✓ Order ${order.id} → concluido`);
    }
  }

  console.log("\nConcluído!");
})();