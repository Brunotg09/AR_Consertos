import { NextRequest } from "next/server";
import { requireOwner } from "@/lib/owner-api";
import { ok, badRequest, serverError } from "@/lib/partner-api-helpers";
import { listSystemEvents } from "@/lib/system-event-store";

/**
 * GET /api/admin/owner/events?status=open&severity=critical&source=webhook&limit=100
 * Eventos locais do sistema capturados no servidor — SOMENTE o dono.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const owner = await requireOwner();
    if (!owner.ok) return owner.error;

    const params = req.nextUrl.searchParams;
    const status = params.get("status") ?? undefined;
    const severity = params.get("severity") ?? undefined;
    const source = params.get("source") ?? undefined;
    const limitRaw = params.get("limit");
    const limit = limitRaw ? Number(limitRaw) : undefined;

    if (limitRaw && (!Number.isFinite(limit) || (limit as number) < 1)) {
      return badRequest("Limit inválido.");
    }

    const events = await listSystemEvents({ status, severity, source, limit });
    return ok({ events });
  } catch (err) {
    return serverError("Erro ao carregar eventos", err);
  }
}
