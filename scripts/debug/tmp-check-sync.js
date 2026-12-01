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
  // Check the specific order
  const orderId = "67837833-15a2-494a-9e48-76b0f0340afd";
  const { data: order } = await sb.from("orders").select("*").eq("id", orderId).single();
  console.log("ORDER:", JSON.stringify(order, null, 2));

  const { data: items } = await sb.from("order_items").select("*").eq("order_id", orderId);
  console.log("\nORDER_ITEMS:", JSON.stringify(items, null, 2));

  // Check service_order
  const soId = "a4b43c56-f1bf-492f-b3f2-1bbfee5dfa77";
  const { data: so } = await sb.from("service_orders").select("*").eq("id", soId).single();
  console.log("\nSERVICE_ORDER:", JSON.stringify(so, null, 2));
})();