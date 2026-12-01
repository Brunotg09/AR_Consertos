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
  // Check order_item after sync
  const { data: item, error: itemErr } = await sb
    .from("order_items")
    .select("*")
    .eq("id", 38)
    .single();
  if (itemErr) throw itemErr;
  console.log("ORDER_ITEM 38:");
  console.log("  status:", item.status);
  console.log("  completed_at:", item.completed_at);
  console.log("  payment_status:", item.payment_status);
  console.log("  amount_paid:", item.amount_paid);
  console.log("  payment_method:", item.payment_method);
  console.log("  remaining_amount:", item.remaining_amount);
  console.log("  service_order_id:", item.service_order_id);

  // Check order
  const { data: order, error: orderErr } = await sb
    .from("orders")
    .select("*")
    .eq("id", "67837833-15a2-494a-9e48-76b0f0340afd")
    .single();
  if (orderErr) throw orderErr;
  console.log("\nORDER:");
  console.log("  status:", order.status);
  console.log("  payment_method:", order.payment_method);
  console.log("  payment_confirmed:", order.payment_confirmed);

  // Check service_order
  const { data: so, error: soErr } = await sb
    .from("service_orders")
    .select("id, status, payment_status, amount_paid, payment_method, completed_at")
    .eq("id", "a4b43c56-f1bf-492f-b3f2-1bbfee5dfa77")
    .single();
  if (soErr) throw soErr;
  console.log("\nSERVICE_ORDER:");
  console.log("  status:", so.status);
  console.log("  payment_status:", so.payment_status);
  console.log("  amount_paid:", so.amount_paid);
  console.log("  payment_method:", so.payment_method);
  console.log("  completed_at:", so.completed_at);
})();