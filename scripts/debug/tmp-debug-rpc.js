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
  
  // Test the RPC with detailed error
  try {
    const { data, error } = await sb.rpc("submit_service_rating_public", {
      p_rating_token: token,
      p_rating: 5,
      p_review: "teste debug"
    });
    console.log("Success:", data);
    if (error) console.error("RPC Error:", error);
  } catch (e) {
    console.error("Exception:", e);
  }
  
  // Also check the service_order status
  const { data: so } = await sb
    .from("service_orders")
    .select("id, status, rated_at, rating_token, accepted_by, partner_id")
    .eq("rating_token", "2e90e547-88a5-4189-8743-3b343faac2c5")
    .single();
  
  console.log("\nService Order:");
  console.log("  status:", so.status);
  console.log("  rated_at:", so.rated_at);
  console.log("  rating_token:", so.rating_token);
  console.log("  accepted_by:", so.accepted_by);
  console.log("  partner_id:", so.partner_id);
  
  // Check if partner has user_id
  if (so.accepted_by) {
    const { data: partner } = await sb
      .from("partners")
      .select("id, user_id")
      .eq("id", so.accepted_by)
      .single();
    console.log("\nPartner:");
    console.log("  id:", partner.id);
    console.log("  user_id:", partner.user_id);
  }
})();