import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin, ok, badRequest, serverError } from "@/lib/partner-api-helpers";
import { z } from "zod";

/**
 * Metas & Economia da EMPRESA (admin).
 *
 * GET  /api/admin/goals?month=YYYY-MM  -> meta + calculos + lista de investimentos
 * PATCH /api/admin/goals                -> upsert da meta do mes
 */

export const dynamic = "force-dynamic";

const MonthSchema = z.string().regex(/^\d{4}-\d{2}$/, "Mês inválido (use YYYY-MM)");

const GoalUpdateSchema = z.object({
  month: MonthSchema.optional(),
  revenue_target: z.number().min(0).optional(),
  margin_target: z.number().min(0).max(100).optional(),
});

function monthStart(input?: string | null): string {
  if (input && /^\d{4}-\d{2}$/.test(input)) return `${input}-01`;
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function GET(req: NextRequest) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const month = monthStart(req.nextUrl.searchParams.get("month"));
    const monthDate = new Date(`${month}T00:00:00`);
    const nextMonth = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 1);
    const startIso = monthDate.toISOString();
    const endIso = nextMonth.toISOString();

    // ---- Meta do mes ----
    const { data: goal } = await admin
      .from("company_goals")
      .select("*")
      .eq("month", month)
      .maybeSingle();

    // ---- Receita PROPRIA do mes (itens sem parceiro) ----
    const { data: orders } = await admin
      .from("orders")
      .select("id, created_at, status")
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .neq("status", "cancelado");

    const orderIds = (orders ?? []).map((o) => o.id);
    let ownRevenue = 0;
    let ordersWithOwnRevenue = 0;

    if (orderIds.length) {
      const { data: items } = await admin
        .from("order_items")
        .select("order_id, price, quantity, partner_id, service_order_id")
        .in("order_id", orderIds);

      const ownByOrder = new Map<string, number>();
      for (const item of items ?? []) {
        if (item.partner_id || item.service_order_id) continue;
        const value = Number(item.price ?? 0) * Number(item.quantity ?? 1);
        ownRevenue += value;
        ownByOrder.set(item.order_id, (ownByOrder.get(item.order_id) ?? 0) + value);
      }
      ordersWithOwnRevenue = Array.from(ownByOrder.values()).filter((v) => v > 0).length;
    }

    // ---- OS de parceiros concluidas no mes ----
    const { data: partnerSOs } = await admin
      .from("service_orders")
      .select("id, total, partner_value, commission_value, status, completed_at")
      .eq("status", "completed")
      .not("partner_id", "is", null)
      .gte("completed_at", startIso)
      .lt("completed_at", endIso);

    const partnerList = partnerSOs ?? [];
    const grossFromPartners = partnerList.reduce((s, so) => s + (Number(so.total) ?? 0), 0);
    const partnerPayout = partnerList.reduce((s, so) => s + (Number(so.partner_value) ?? 0), 0);
    const commissionReceived = partnerList.reduce((s, so) => s + (Number(so.commission_value) ?? 0), 0);

    // ---- Investimentos ----
    const { data: investments } = await admin
      .from("company_investments")
      .select("*")
      .order("status", { ascending: true })
      .order("created_at", { ascending: false });

    const allInvestments = investments ?? [];
    const monthInvestments = goal
      ? allInvestments.filter((i) => i.goal_id === goal.id && i.status !== "cancelled")
      : [];
    const backlog = allInvestments.filter(
      (i) => !i.goal_id && i.status !== "cancelled"
    );

    const investedBudget = monthInvestments.reduce((s, i) => s + (Number(i.estimated_value) ?? 0), 0);
    // Só conta como investimento realizado o que foi de fato comprado
    const investedSpent = monthInvestments.reduce(
      (s, i) => s + (i.status === "purchased" ? Number(i.paid_value ?? 0) : 0),
      0
    );
    const backlogBudget = backlog.reduce((s, i) => s + (Number(i.estimated_value) ?? 0), 0);

    // ---- Calculos ----
    const revenueTarget = Number(goal?.revenue_target ?? 0);
    const marginTarget = Number(goal?.margin_target ?? 0);

    // BASE DA META = receita propria + COMISSAO dos parceiros.
    // O valor integral da oferta do parceiro NAO entra na meta: a maior parte
    // e repassada ao parceiro, e so a comissao que sobra para a empresa.
    const baseMeta = ownRevenue + commissionReceived;

    // Volume total de servicos vendidos (base do % de margem).
    // NAO e "faturamento da empresa": parte disso vai para os parceiros.
    const volumeTotal = ownRevenue + grossFromPartners;

    // Faturamento DA EMPRESA = receita propria + comissao (ja liquido do repasse)
    const faturamentoEmpresa = baseMeta;
    const margemRetida = baseMeta;
    const margemPercent = volumeTotal > 0 ? round2((margemRetida / volumeTotal) * 100) : 0;

    // A comissao ja e liquida (total da oferta - repasse ao parceiro).
    // Subtrair o repasse de novo deixaria o resultado negativo.
    const resultadoLiquido = margemRetida - investedSpent;
    const margemLiquidaPercent = volumeTotal > 0 ? round2((resultadoLiquido / volumeTotal) * 100) : 0;

    const progressoMeta =
      revenueTarget > 0 ? round2(Math.min(100, (baseMeta / revenueTarget) * 100)) : 0;
    const faltaParaMeta = Math.max(0, round2(revenueTarget - baseMeta));

    // Projecao: ritmo x dias do mes
    const now = new Date();
    const isCurrentMonth = monthDate.getFullYear() === now.getFullYear() && monthDate.getMonth() === now.getMonth();
    const daysInMonth = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0).getDate();
    const daysElapsed = isCurrentMonth ? now.getDate() : daysInMonth;
    const projecaoMes = daysElapsed > 0 ? round2((baseMeta / daysElapsed) * daysInMonth) : baseMeta;

    const faltaParaMargem =
      volumeTotal > 0 && marginTarget > margemPercent
        ? round2(((marginTarget - margemPercent) / 100) * volumeTotal)
        : 0;

    return ok({
      goal: goal ?? null,
      month,
      calculations: {
        // Base da meta: receita propria + comissao (nunca o valor integral da oferta)
        base_meta: round2(baseMeta),
        receita_propria: round2(ownRevenue),
        revenue_target: revenueTarget,
        progresso_meta_percent: progressoMeta,
        falta_para_meta: faltaParaMeta,
        projecao_mes: projecaoMes,
        meta_atingida: revenueTarget > 0 && baseMeta >= revenueTarget,
        orders_with_own_revenue: ordersWithOwnRevenue,
        ticket_medio_proprio:
          ordersWithOwnRevenue > 0 ? round2(ownRevenue / ordersWithOwnRevenue) : 0,

        // Faturamento DA EMPRESA (servicos proprios + comissao)
        faturamento_empresa: round2(faturamentoEmpresa),
        // Volume total vendido (inclui o bruto das ofertas de parceiros)
        volume_total: round2(volumeTotal),
        gross_parceiros: round2(grossFromPartners),
        repasse_parceiros: round2(partnerPayout),
        comissao_recebida: round2(commissionReceived),
        margin_retida: round2(margemRetida),
        margin_percent: margemPercent,
        margin_target: marginTarget,
        falta_para_margem: faltaParaMargem,
        margin_atingida: marginTarget > 0 && margemPercent >= marginTarget,

        investimento_orcado: round2(investedBudget),
        investimento_gasto: round2(investedSpent),
        backlog_orcado: round2(backlogBudget),
        backlog_count: backlog.length,
        resultado_liquido: round2(resultadoLiquido),
        margin_liquida_percent: margemLiquidaPercent,
      },
      investments: allInvestments,
    });
  } catch (err) {
    return serverError("Não foi possível carregar as metas", err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const parsed = GoalUpdateSchema.safeParse(body ?? {});
    if (!parsed.success) return badRequest("Dados inválidos");
    const input = parsed.data;

    const month = monthStart(input.month ?? (body as { month?: string } | null)?.month);

    const update: Record<string, unknown> = { month };
    if (input.revenue_target !== undefined) update.revenue_target = input.revenue_target;
    if (input.margin_target !== undefined) update.margin_target = input.margin_target;

    const { data, error } = await admin
      .from("company_goals")
      .upsert(update, { onConflict: "month" })
      .select("*")
      .single();

    if (error) throw error;
    return ok(data);
  } catch (err) {
    return serverError("Não foi possível salvar as metas", err);
  }
}
