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
    .select("id, status, total, partner_value, commission_percentage, commission_value, payment_status, amount_paid, remaining_amount, completed_at")
    .eq("status", "completed")
    .order("completed_at", { ascending: false })
    .limit(30);
  if (error) throw error;

  console.log("total de OS concluídas:", data.length);
  const dist = {};
  for (const r of data) dist[String(r.payment_status)] = (dist[String(r.payment_status)] || 0) + 1;
  console.log("distribuição payment_status:", dist);

  for (const r of data) {
    console.log(
      [
        r.id.slice(0, 8),
        "total=", r.total,
        "partner_value=", r.partner_value,
        "comm%", r.commission_percentage,
        "comm=", r.commission_value,
        "pay_status=", r.payment_status,
        "paid=", r.amount_paid,
        "resta=", r.remaining_amount,
        "concl=", r.completed_at ? String(r.completed_at).slice(0, 10) : null,
      ].join(" ")
    );
  }

  // Qual plano o parceiro de teste tem (define visão básica ou detalhada)
  const { data: subs } = await sb
    .from("partner_subscriptions")
    .select("id, status, partner_plans!plan_id(slug, name)")
    .eq("partner_id", "8c714970-d28f-4149-9e6f-9b54839a3ee9");
  console.log("\nassinaturas:", JSON.stringify(subs));
})();
