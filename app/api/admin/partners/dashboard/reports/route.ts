import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireAdmin, ok, badRequest, serverError } from "@/lib/partner-api-helpers";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/partners/dashboard/reports
 * Relatório consolidado do admin.
 * query: month? (YYYY-MM), partner_id?, format? (json|csv)
 * Agrega:
 * - total_partners, active_partners
 * - total_revenue (sum partner_value completed)
 * - total_commission (sum commission_value)
 * - partners_with_goals_met
 * - avg_conversion_rate (accepted/offers)
 * - avg_duration_hours
 * - overdue_partners (open > 7d)
 * - ranking por parceiro
 */
export async function GET(req: NextRequest) {
  try {
    const { isAdmin, error: adminError } = await requireAdmin();
    if (adminError) return adminError;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const params = req.nextUrl.searchParams;
    const month = params.get("month") ?? new Date().toISOString().slice(0, 7); // YYYY-MM
    const partnerId = params.get("partner_id") ?? undefined;
    const format = params.get("format") ?? "json";

    const monthStart = new Date(`${month}-01`).toISOString();
    const monthEnd = new Date(new Date(monthStart).getFullYear(), new Date(monthStart).getMonth() + 1, 1).toISOString();

    // Parceiros
    // partners NAO tem coluna "cnpj" (so `cpf`): o select com `cnpj` retornava
    // PGRST204 e derrubava o relatorio inteiro. `cnpj` nao era usado em lugar
    // nenhum da rota — removido.
    let partnersQuery = admin.from("partners").select("id, full_name, active, created_at");
    if (partnerId) partnersQuery = partnersQuery.eq("id", partnerId);

    const { data: partners, error: partnersError } = await partnersQuery;
    if (partnersError) throw partnersError;

    const totalPartners = partners?.length ?? 0;
    const activePartners = partners?.filter((p) => p.active).length ?? 0;

    // Service Orders do mês
    let soQuery = admin
      .from("service_orders")
      .select("id, partner_id, partner_value, commission_value, status, accepted_at, completed_at, created_at")
      .gte("created_at", monthStart)
      .lt("created_at", monthEnd);
    if (partnerId) soQuery = soQuery.eq("partner_id", partnerId);

    const { data: sos, error: soError } = await soQuery;
    if (soError) throw soError;

    const completedSOs = sos?.filter((s) => s.status === "completed") ?? [];
    const acceptedSOs = sos?.filter((s) => ["accepted", "assigned_partner", "completed"].includes(s.status)) ?? [];

    const totalRevenue = completedSOs.reduce((sum, s) => sum + (s.partner_value ?? 0), 0);
    const totalCommission = completedSOs.reduce((sum, s) => sum + (s.commission_value ?? 0), 0);

    // Taxa de conversão (aceitas / ofertadas)
    const offeredSOs = sos?.filter((s) => s.status === "offered") ?? [];
    const conversionRate = (offeredSOs.length + acceptedSOs.length) > 0
      ? acceptedSOs.length / (offeredSOs.length + acceptedSOs.length)
      : 0;

    // Duração média (aceita -> concluída) em horas
    const durations = completedSOs
      .filter((s) => s.accepted_at && s.completed_at)
      .map((s) => (new Date(s.completed_at!).getTime() - new Date(s.accepted_at!).getTime()) / 36e5);
    const avgDurationHours = durations.length > 0
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : 0;

    // Atrasados (abertas/em_andamento > 7 dias)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: overdue, error: overdueError } = await admin
      .from("service_orders")
      .select("id, partner_id")
      .in("status", ["accepted", "assigned_partner", "em_andamento"])
      .lt("updated_at", sevenDaysAgo);
    if (overdueError) throw overdueError;

    // Metas atingidas
    const { data: goals } = await admin
      .from("partner_goals")
      .select("partner_id, revenue_target")
      .eq("month", `${month}-01`)
      .in("partner_id", partners?.map((p) => p.id) ?? []);
    const goalsMet = (goals ?? []).filter((g) => {
      const partnerRevenue = completedSOs
        .filter((s) => s.partner_id === g.partner_id)
        .reduce((sum, s) => sum + (s.partner_value ?? 0), 0);
      return partnerRevenue >= (g.revenue_target ?? 0);
    }).length;

    // Ranking
    const revenueByPartner = new Map<string, { revenue: number; commission: number; services: number; rating: number }>();
    for (const so of completedSOs) {
      const entry = revenueByPartner.get(so.partner_id) ?? { revenue: 0, commission: 0, services: 0, rating: 0 };
      entry.revenue += so.partner_value ?? 0;
      entry.commission += so.commission_value ?? 0;
      entry.services += 1;
      revenueByPartner.set(so.partner_id, entry);
    }

    const ranking = (partners ?? [])
      .map((p) => {
        const r = revenueByPartner.get(p.id) ?? { revenue: 0, commission: 0, services: 0, rating: 0 };
        return {
          partner_id: p.id,
          name: p.full_name,
          revenue: r.revenue,
          commission: r.commission,
          services: r.services,
          rating: r.rating,
        };
      })
      .sort((a, b) => b.revenue - a.revenue);

    const report = {
      period: month,
      summary: {
        total_partners: totalPartners,
        active_partners: activePartners,
        total_revenue: Math.round(totalRevenue * 100) / 100,
        total_commission: Math.round(totalCommission * 100) / 100,
        partners_with_goals_met: goalsMet,
        avg_conversion_rate: Math.round(conversionRate * 10000) / 100, // %
        avg_duration_hours: Math.round(avgDurationHours * 100) / 100,
        overdue_partners: overdue?.length ?? 0,
      },
      ranking,
    };

    if (format === "csv") {
      const headers = ["partner_id", "name", "revenue", "commission", "services", "rating"];
      const rows = ranking.map((r) => [r.partner_id, r.name, r.revenue, r.commission, r.services, r.rating]);
      const csv = [headers.join(","), ...rows.map((row) => row.join(","))].join("\n");
      return new Response(csv, {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="report_${month}.csv"` },
      });
    }

    return ok(report);
  } catch (err) {
    return serverError("Não foi possível gerar o relatório", err);
  }
}