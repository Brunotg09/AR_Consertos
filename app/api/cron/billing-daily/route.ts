import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { isCronAuthorized, runBillingDaily } from "@/lib/billing-cron";
import { reportOperationalError } from "@/lib/system-event-store";
import { makeLifecycleDeps, readFullPrice } from "@/lib/billing-deps";
import { OFFER } from "@/lib/billing-rules";
import type { SubscriptionSnapshot } from "@/lib/subscription-lifecycle";

/**
 * GET /api/cron/billing-daily
 * Cron único diário (spec 5), protegido por CRON_SECRET:
 *   1. transições promocionais pendentes (PUT de preço no MP);
 *   2. carências vencidas (pausa remota → downgrade local);
 *   3. cortesias expiradas (retorno ao Básico).
 *
 * Falha em um item não impede os demais; resposta só com ids/outcomes
 * (sem PII).
 */

const COLUMNS =
  "id, partner_id, plan_id, status, mp_preapproval_id, promo_payments_count, " +
  "price_transition_pending, mp_transaction_amount, grace_ends_at, expires_at";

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
    const now = new Date();
    const report = await runBillingDaily(
      {
        lifecycle: makeLifecycleDeps(admin),
        listPriceTransitions: async () => {
          const { data, error } = await admin
            .from("partner_subscriptions")
            .select(COLUMNS)
            .eq("price_transition_pending", true)
            .not("mp_preapproval_id", "is", null);
          if (error) throw new Error(error.message);
          return (data ?? []) as unknown as SubscriptionSnapshot[];
        },
        listGraceExpired: async () => {
          const { data, error } = await admin
            .from("partner_subscriptions")
            .select(COLUMNS)
            .eq("status", "grace_period")
            .not("grace_ends_at", "is", null)
            .lt("grace_ends_at", now.toISOString());
          if (error) throw new Error(error.message);
          return (data ?? []) as unknown as SubscriptionSnapshot[];
        },
        listCourtesyExpired: async () => {
          const { data, error } = await admin
            .from("partner_subscriptions")
            .select(COLUMNS)
            .in("status", ["active", "grace_period"])
            .not("expires_at", "is", null)
            .lt("expires_at", now.toISOString());
          if (error) throw new Error(error.message);
          return (data ?? []) as unknown as SubscriptionSnapshot[];
        },
        fullPriceFor: (sub) =>
          readFullPrice(admin, sub.plan_id, OFFER.fullPrice),
      },
      now
    );

    const totals = Object.fromEntries(
      Object.entries(report).map(([step, items]) => [step, items.length])
    );
    return NextResponse.json({ ok: true, processed: totals, report });
  } catch (err) {
    console.error("[cron/billing-daily] erro:", err);
    await reportOperationalError({
      source: "cron",
      route: "/api/cron/billing-daily",
      error: err,
      severity: "critical",
    });
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}
