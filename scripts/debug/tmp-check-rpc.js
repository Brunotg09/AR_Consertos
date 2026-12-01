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
  const token = "2e90e547-88a5-4189-8743-3b343faac2c5";
  
  // Check if RPC exists
  const { data: rpcExists } = await sb.rpc("get_service_order_by_rating_token", { p_rating_token: token });
  console.log("get_service_order_by_rating_token:", rpcExists);
  
  // Check service_order directly
  const { data: so, error } = await sb
    .from("service_orders")
    .select("id, status, rating_token, rated_at, rating, review, completed_at")
    .eq("rating_token", token)
    .single();
  
  if (error) {
    console.error("Error:", error);
    return;
  }
  
  console.log("Service Order:");
  console.log("  id:", so.id);
  console.log("  status:", so.status);
  console.log("  rating_token:", so.rating_token);
  console.log("  rated_at:", so.rated_at);
  console.log("  rating:", so.rating);
  console.log("  review:", so.review);
  console.log("  completed_at:", so.completed_at);
  
  // Check if submit_service_rating_public exists
  try {
    const { data, error: rpcErr } = await sb.rpc("submit_service_rating_public", {
      p_rating_token: token,
      p_rating: 5,
      p_review: "teste"
    });
    console.log("\nsubmit_service_rating_public result:", data);
    if (rpcErr) console.error("RPC Error:", rpcErr);
  } catch (e) {
    console.error("\nRPC submit_service_rating_public failed:", e);
  }
})();