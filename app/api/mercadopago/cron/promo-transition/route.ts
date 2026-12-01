import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";

/**
 * GET /api/mercadopago/cron/promo-transition
 * Cron job (ex.: a cada hora) que verifica assinaturas onde:
 * - promo_applied = true
 * - mp_payment_count >= 5
 * - promo_ends_at > now (ainda não processou a transição)
 *
 * Chama o endpoint de update-amount para cada uma.
 *
 * Protegido por CRON_SECRET no header Authorization.
 */
export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    const cronSecret = process.env.CRON_SECRET;

    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
    }

    const admin = createAdminSupabase();
    if (!admin) return NextResponse.json({ error: "Serviço indisponível" }, { status: 500 });

    // Busca assinaturas que precisam de transição
    // 1º mês grátis (trial_days=30) + 4 meses pagos na promo = 4 pagamentos antes da transição
    const { data: subs, error } = await admin
      .from("partner_subscriptions")
      .select("id, mp_preapproval_id, plan_id, mp_payment_count, promo_ends_at")
      .eq("promo_applied", true)
      .gte("mp_payment_count", 4)
      .gt("promo_ends_at", new Date().toISOString()) // ainda não processou
      .not("mp_preapproval_id", "is", null);

    if (error) throw error;

    if (!subs || subs.length === 0) {
      return NextResponse.json({ processed: 0, message: "Nenhuma transição pendente" });
    }

    // Busca o preço cheio de cada plano
    const planIds = Array.from(new Set(subs.map((s) => s.plan_id)));
    const { data: plans } = await admin
      .from("partner_plans")
      .select("id, price_monthly")
      .in("id", planIds);

    const priceMap = new Map(plans?.map((p) => [p.id, p.price_monthly]) ?? []);

    const results = [];

    for (const sub of subs) {
      const fullPrice = priceMap.get(sub.plan_id);
      if (!fullPrice) {
        results.push({ subscription_id: sub.id, error: "Plano não encontrado" });
        continue;
      }

      // Chama internamente o update-amount (reusa a lógica)
      const mpAccessToken = process.env.MP_ACCESS_TOKEN;
      if (!mpAccessToken) {
        results.push({ subscription_id: sub.id, error: "MP não configurado" });
        continue;
      }

      const mpRes = await fetch(
        `https://api.mercadopago.com/preapproval/${sub.mp_preapproval_id}`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${mpAccessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            auto_recurring: { transaction_amount: fullPrice },
          }),
        });

      const mpData = await mpRes.json().catch(() => ({}));

      if (!mpRes.ok) {
        results.push({ subscription_id: sub.id, error: mpData });
        continue;
      }

      // Atualiza local
      await admin
        .from("partner_subscriptions")
        .update({
          promo_ends_at: new Date().toISOString(),
          promo_applied: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", sub.id);

      // Notifica parceiro
      await admin.from("partner_notifications").insert({
        partner_id: (await admin
          .from("partner_subscriptions")
          .select("partner_id")
          .eq("id", sub.id)
          .single()).data?.partner_id,
        type: "promo_ending",
        title: "Promoção encerrada",
        message: `Sua promoção acabou. O valor mensal agora é R$ ${fullPrice.toFixed(2)}.`,
        data: { subscription_id: sub.id, new_amount: fullPrice },
      });

      results.push({ subscription_id: sub.id, success: true, new_amount: fullPrice });
    }

    return NextResponse.json({ processed: results.length, results });
  } catch (err) {
    console.error("Cron promo-transition erro:", err);
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}