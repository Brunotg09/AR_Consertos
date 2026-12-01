import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  getPartnerId,
  ok,
  badRequest,
  serverError,
  GoalsUpdateSchema,
  zodErrorMessage,
} from "@/lib/partner-api-helpers";
import { getEffectivePartnerPlan } from "@/lib/partner-plan";

function monthStart(input?: string | null): string {
  // input: "YYYY-MM"
  const now = new Date();
  const base = input && /^\d{4}-\d{2}$/.test(input) ? input : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  return `${base}-01`;
}

/**
 * GET /api/partner/goals?month=YYYY-MM
 * Metas & economia do mês + progresso calculado.
 */
export async function GET(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const month = monthStart(req.nextUrl.searchParams.get("month"));
    const effective = await getEffectivePartnerPlan(admin, partnerId!);

    let { data: goal } = await admin
      .from("partner_goals")
      .select("*")
      .eq("partner_id", partnerId)
      .eq("month", month)
      .maybeSingle();

    if (!goal) {
      const { data: created, error: createError } = await admin
        .from("partner_goals")
        .insert({
          partner_id: partnerId,
          month,
          revenue_target: 10000,
          savings_mode: "percentage",
          savings_value: 20,
          auto_savings: true,
        })
        .select("*")
        .single();
      if (createError) throw createError;
      goal = created;
    }

    // Receita do mês (OS concluídas)
    const start = new Date(`${month}T00:00:00`);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    const { data: orders } = await admin
      .from("service_orders")
      .select("id, partner_value, total, completed_at")
      .or(`partner_id.eq.${partnerId},accepted_by.eq.${partnerId}`)
      .eq("status", "completed")
      .gte("completed_at", start.toISOString())
      .lt("completed_at", end.toISOString());

    const completed = orders ?? [];
    const actualRevenue = completed.reduce(
      (sum, o) => sum + Number(o.partner_value ?? 0),
      0
    );
    const target = Number(goal.revenue_target ?? 0);
    const savingsValue = Number(goal.savings_value ?? 0);
    const projectedSavings =
      goal.savings_mode === "fixed"
        ? savingsValue * completed.length
        : Math.round(actualRevenue * (savingsValue / 100) * 100) / 100;
    const progress = target > 0 ? Math.min(100, (actualRevenue / target) * 100) : 0;
    const missing = Math.max(0, target - actualRevenue);

    return ok({
      goal,
      locked: !effective.limits.allowsGoalsEconomy,
      progress: {
        actual_revenue: Math.round(actualRevenue * 100) / 100,
        completed_services: completed.length,
        progress_percentage: Math.round(progress * 100) / 100,
        projected_savings: projectedSavings,
        missing_to_target: Math.round(missing * 100) / 100,
        is_target_met: target > 0 && actualRevenue >= target,
      },
    });
  } catch (err) {
    return serverError("Não foi possível carregar as metas", err);
  }
}

/**
 * PATCH /api/partner/goals
 * Body: { month?, revenue_target?, savings_mode?, savings_value?, auto_savings? }
 * Recurso do plano Premium/Cortesia.
 */
export async function PATCH(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const effective = await getEffectivePartnerPlan(admin, partnerId!);
    if (!effective.limits.allowsGoalsEconomy) {
      return badRequest(
        "Metas & Economia são recursos do plano Premium/Cortesia. Faça upgrade para liberar."
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = GoalsUpdateSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return badRequest("Dados inválidos", zodErrorMessage(parsed.error));
    }
    const input = parsed.data;
    const month = monthStart((body as { month?: string } | null)?.month);

    const update: Record<string, unknown> = {
      partner_id: partnerId,
      month,
      updated_at: new Date().toISOString(),
    };
    if (input.revenue_target !== undefined) update.revenue_target = input.revenue_target;
    if (input.savings_mode !== undefined) update.savings_mode = input.savings_mode;
    if (input.savings_value !== undefined) update.savings_value = input.savings_value;
    if (input.auto_savings !== undefined) update.auto_savings = input.auto_savings;

    const { data, error: upsertError } = await admin
      .from("partner_goals")
      .upsert(update, { onConflict: "partner_id,month" })
      .select("*")
      .single();

    if (upsertError) throw upsertError;

    return ok(data);
  } catch (err) {
    return serverError("Não foi possível salvar as metas", err);
  }
}
