import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { requireOwner } from "@/lib/owner-api";
import { ok, badRequest, serverError } from "@/lib/partner-api-helpers";
import { currentPeriod, loadOwnerFinance } from "@/lib/owner-dashboard";

/**
 * GET /api/admin/owner/finance?period=YYYY-MM
 * Receita total e receita individual por parceiro — SOMENTE o dono.
 * Administradores comuns recebem 403 sem nenhum valor.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const owner = await requireOwner();
    if (!owner.ok) return owner.error;

    const period = req.nextUrl.searchParams.get("period") ?? currentPeriod();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      return badRequest("Período inválido. Use o formato YYYY-MM.");
    }

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const finance = await loadOwnerFinance(admin, period);
    if (!finance) return serverError("Falha ao carregar o financeiro");

    return ok(finance);
  } catch (err) {
    return serverError("Erro ao carregar o financeiro", err);
  }
}
