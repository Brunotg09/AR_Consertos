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

(async () => {
  const { data: oi } = await sb.from("order_items").select("*").eq("id", 38).single();
  console.log("colunas order_items:");
  console.log(Object.keys(oi).sort().join(", "));

  const { data: o } = await sb.from("orders").select("*").eq("id", "67837833-15a2-494a-9e48-76b0f0340afd").single();
  console.log("\ncolunas orders:");
  console.log(Object.keys(o).sort().join(", "));
})();
