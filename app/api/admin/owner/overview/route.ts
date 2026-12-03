import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireOwner } from "@/lib/owner-api";
import { serverError, ok } from "@/lib/partner-api-helpers";
import {
  currentPeriod,
  loadOwnerFinance,
  loadOwnerStats,
} from "@/lib/owner-dashboard";

/**
 * GET /api/admin/owner/overview
 * Visão geral exclusiva do proprietário: estatísticas + financeiro do mês.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const owner = await requireOwner();
    if (!owner.ok) return owner.error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const period = currentPeriod();
    const [stats, finance] = await Promise.all([
      loadOwnerStats(admin),
      loadOwnerFinance(admin, period),
    ]);

    if (!stats || !finance) return serverError("Falha ao carregar o painel");

    return ok({
      stats,
      finance,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return serverError("Erro ao carregar o painel", err);
  }
}
