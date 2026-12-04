import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { isCronAuthorized, runBillingDaily } from "@/lib/billing-cron";
import { makeLifecycleDeps, readFullPrice } from "@/lib/billing-deps";
import { OFFER } from "@/lib/billing-rules";
import type { SubscriptionSnapshot } from "@/lib/subscription-lifecycle";

/**
 * GET /api/mercadopago/cron/promo-transition
 *
 * Mantém o endpoint legado funcionando, mas a lógica é a MESMA do cron
 * diário (T11): apenas o passo 1 — transições promocionais pendentes
 * (`price_transition_pending` → PUT de preço no MP → confirmação local).
 * O cron agendado é /api/cron/billing-daily; este caminho existe para
 * reprocessamento manual pontual.
 */
export async function GET(req: NextRequest) {
  const authorization = req.headers.get("authorization");
  if (!isCronAuthorized(authorization, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  }

  const admin = createAdminSupabase();
  if (!admin) {
    return NextResponse.json({ error: "Serviço indisponível" }, { status: 500 });
  }

  try {
    const report = await runBillingDaily(
      {
        lifecycle: makeLifecycleDeps(admin),
        listPriceTransitions: async () => {
          const { data, error } = await admin
            .from("partner_subscriptions")
            .select(
              "id, partner_id, plan_id, status, mp_preapproval_id, promo_payments_count, " +
                "price_transition_pending, mp_transaction_amount, grace_ends_at, expires_at"
            )
            .eq("price_transition_pending", true)
            .not("mp_preapproval_id", "is", null);
          if (error) throw new Error(error.message);
          return (data ?? []) as unknown as SubscriptionSnapshot[];
        },
        // Passos 2 e 3 ficam com o cron diário.
        listGraceExpired: async () => [],
        listCourtesyExpired: async () => [],
        fullPriceFor: (sub) => readFullPrice(admin, sub.plan_id, OFFER.fullPrice),
      },
      new Date()
    );

    return NextResponse.json({
      processed: report.price_transitions.length,
      results: report.price_transitions,
    });
  } catch (err) {
    console.error("Cron promo-transition erro:", err);
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}
