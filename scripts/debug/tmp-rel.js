const fs = require("fs");
const path = require("path");
// .env fica na raiz do projeto (scripts/debug -> scripts -> raiz)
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
const ORDER_ID = "67837833-15a2-494a-9e48-76b0f0340afd";

(async () => {
  const { data: items, error } = await sb
    .from("order_items")
    .select("*")
    .eq("order_id", ORDER_ID);
  console.log("order_items:", error ? "ERRO " + error.message : items.length);
  for (const i of items || []) {
    console.log(JSON.stringify({
      id: i.id,
      item_type: i.item_type,
      item_name: i.item_name,
      status: i.status,
      payment_status: i.payment_status,
      amount_paid: i.amount_paid,
      price: i.price,
      scheduled_date: i.scheduled_date,
      completed_at: i.completed_at,
      warranty_expires_at: i.warranty_expires_at,
      diagnosis: i.diagnosis,
      service_order_id: i.service_order_id,
      partner_id: i.partner_id,
      entrega_data: i.entrega_data,
      os_enviada: i.entrega_os_enviada,
    }, null, 2));
  }

  const { data: o } = await sb.from("orders").select("*").eq("id", ORDER_ID).single();
  console.log("\norder:", JSON.stringify({
    id: o.id, status: o.status, total: o.total, payment_status: o.payment_status,
    amount_paid: o.amount_paid, payment_method: o.payment_method, partner_id: o.partner_id,
    remaining_amount: o.remaining_amount, mp_payment_id: o.mp_payment_id, payment_confirmed: o.payment_confirmed,
  }, null, 2));
})();
