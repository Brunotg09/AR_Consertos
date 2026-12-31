import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { getPartnerId, ok, serverError } from "@/lib/partner-api-helpers";
import { getEffectivePartnerPlan } from "@/lib/partner-plan";

export const dynamic = "force-dynamic";

interface SO {
  id: string;
  client_name: string;
  category: string | null;
  total: number | null;
  partner_value: number | null;
  amount_paid: number | null;
  status: string;
  scheduled_date: string | null;
  completed_at: string | null;
  created_at: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Quanto da participação do parceiro já caiu vs. o que ainda está por vir.
 * Rateio pelo que o cliente já pagou na OS (amount_paid / total),
 * independente do status do pagamento.
 */
function split(o: SO) {
  const share = Number(o.partner_value ?? 0);
  const total = Number(o.total ?? 0);
  const paid = Number(o.amount_paid ?? 0);
  const ratio = total > 0 ? Math.min(Math.max(paid / total, 0), 1) : 0;
  const received = round2(share * ratio);
  return { share, received, pending: round2(share - received) };
}

function monthRange(month: string) {
  const start = new Date(`${month}-01T00:00:00`);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  const prevStart = new Date(start.getFullYear(), start.getMonth() - 1, 1);
  const yearStart = new Date(start.getFullYear(), 0, 1);
  return { start, end, prevStart, yearStart };
}

function calc(arr: SO[]) {
  // `partner_value` é o valor que o parceiro recebe. Comissão/taxa da
  // plataforma é informação interna — não é exposta ao parceiro.
  let revenue = 0;
  let received = 0;
  let pending = 0;
  for (const o of arr) {
    const s = split(o);
    revenue += s.share;
    received += s.received;
    pending += s.pending;
  }
  const services = arr.length;
  return {
    revenue: round2(revenue),
    received: round2(received),
    toReceive: round2(pending),
    services,
    avgTicket: services ? round2(revenue / services) : 0,
  };
}

const MONTH_LABELS = [
  "jan", "fev", "mar", "abr", "mai", "jun",
  "jul", "ago", "set", "out", "nov", "dez",
];

const refDate = (o: { completed_at: string | null; created_at: string }) =>
  o.completed_at ? new Date(o.completed_at) : new Date(o.created_at);

/**
 * GET /api/partner/faturamento?month=YYYY-MM
 * Visão geral + metas + detalhado + limites do plano.
 */
export async function GET(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const now = new Date();
    const monthParam = req.nextUrl.searchParams.get("month");
    const month =
      monthParam && /^\d{4}-\d{2}$/.test(monthParam)
        ? monthParam
        : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const { start, end, prevStart, yearStart } = monthRange(month);

    const effective = await getEffectivePartnerPlan(admin, partnerId!);

    const { data, error: queryError } = await admin
      .from("service_orders")
      .select(
        "id, client_name, category, total, partner_value, amount_paid, status, scheduled_date, completed_at, created_at"
      )
      .or(`partner_id.eq.${partnerId},accepted_by.eq.${partnerId}`)
      .order("created_at", { ascending: false })
      .limit(500);

    if (queryError) throw queryError;
    const all = (data ?? []) as SO[];
    const completed = all.filter((o) => o.status === "completed");

    const completedIn = (from: Date, to: Date) =>
      completed.filter((o) => {
        const ref = refDate(o);
        return ref >= from && ref < to;
      });

    const currentMonth = calc(completedIn(start, end));
    const lastMonth = calc(completedIn(prevStart, start));
    const ytdArr = completedIn(yearStart, end);
    // Evolução dos últimos 6 meses (usada na visão detalhada do plano pago)
    const series = Array.from({ length: 6 }, (_, i) => {
      const mStart = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
      const mEnd = new Date(mStart.getFullYear(), mStart.getMonth() + 1, 1);
      const point = calc(completedIn(mStart, mEnd));
      return {
        month: `${mStart.getFullYear()}-${String(mStart.getMonth() + 1).padStart(2, "0")}`,
        label: MONTH_LABELS[mStart.getMonth()],
        revenue: point.revenue,
        services: point.services,
      };
    });
    const pending = all.filter((o) =>
      ["accepted", "in_progress", "em_andamento", "scheduled"].includes(o.status)
    ).length;
    const overdue = all.filter((o) => {
      if (!["accepted", "in_progress", "em_andamento", "scheduled"].includes(o.status)) return false;
      if (!o.scheduled_date) return false;
      return new Date(o.scheduled_date).getTime() < now.getTime() - 7 * 24 * 60 * 60 * 1000;
    }).length;

    // Metas do mês
    const monthDate = `${month}-01`;
    const { data: goal } = await admin
      .from("partner_goals")
      .select("*")
      .eq("partner_id", partnerId)
      .eq("month", monthDate)
      .maybeSingle();

    const target = Number(goal?.revenue_target ?? 0);
    const savingsValue = Number(goal?.savings_value ?? 0);
    const savingsMode = goal?.savings_mode ?? "percentage";
    const actual = currentMonth.revenue;
    const projected =
      savingsMode === "fixed"
        ? savingsValue * currentMonth.services
        : Math.round(actual * (savingsValue / 100) * 100) / 100;

    // Detalhado do mês selecionado
    const detailed = all
      .filter((o) => {
        const ref = new Date(o.created_at);
        return ref >= start && ref < end;
      })
      .slice(0, 200)
      .map((o) => ({
        id: o.id,
        client_name: o.client_name,
        category: o.category,
        total: Number(o.total ?? 0),
        partner_value: Number(o.partner_value ?? 0),
        status: o.status,
        completed_at: o.completed_at,
        created_at: o.created_at,
      }));

    return ok({
      overview: {
        currentMonth,
        lastMonth,
        ytd: calc(ytdArr),
        series,
        pending,
        overdue,
      },
      goals: {
        revenue_target: target,
        savings_mode: savingsMode,
        savings_value: savingsValue,
        actual_revenue: actual,
        completed_services: currentMonth.services,
        progress_percentage:
          target > 0 ? Math.round(Math.min(100, (actual / target) * 100) * 100) / 100 : 0,
        projected_savings: projected,
        missing_to_target: Math.max(0, Math.round((target - actual) * 100) / 100),
        is_target_met: target > 0 && actual >= target,
        has_goal: !!goal,
      },
      detailed,
      limits: {
        planName: effective.plan.name,
        allowsGoalsEconomy: effective.limits.allowsGoalsEconomy,
        allowsAdvancedReports: effective.limits.allowsAdvancedReports,
        isBasico: effective.plan.slug === "basico",
      },
    });
  } catch (err) {
    return serverError("Não foi possível carregar o faturamento", err);
  }
}
