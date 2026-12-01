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
  const { data: so } = await sb
    .from("service_orders")
    .select("id, status, rated_at, rating, review, rating_token")
    .eq("id", "a4b43c56-f1bf-492f-b3f2-1bbfee5dfa77")
    .single();
  
  console.log("Service Order:");
  console.log("  status:", so.status);
  console.log("  rated_at:", so.rated_at);
  console.log("  rating:", so.rating);
  console.log("  review:", so.review);
  console.log("  rating_token:", so.rating_token);
  
  if (so.rated_at) {
    console.log("\n⚠️  rated_at ESTÁ PREENCHIDO - precisa resetar!");
    console.log("Execute no SQL Editor:");
    console.log("UPDATE public.service_orders");
    console.log("SET rated_at = NULL, rating = NULL, review = NULL");
    console.log("WHERE id = 'a4b43c56-f1bf-492f-b3f2-1bbfee5dfa77';");
  } else {
    console.log("\n✅ rated_at é NULL - pode testar!");
  }
})();