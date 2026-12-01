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
  const { data, error } = await sb
    .from("service_orders")
    .select("*")
    .eq("id", "a4b43c56-f1bf-492f-b3f2-1bbfee5dfa77")
    .single();
  if (error) throw error;
  console.log("colunas de service_orders:");
  console.log(Object.keys(data).sort().join(", "));
  console.log("\npaid_at existe?", "paid_at" in data);
})();
