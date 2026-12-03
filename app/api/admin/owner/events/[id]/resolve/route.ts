import { NextRequest } from "next/server";
import { requireOwner } from "@/lib/owner-api";
import { ok, notFound, serverError } from "@/lib/partner-api-helpers";
import { resolveSystemEvent } from "@/lib/system-event-store";

/**
 * POST /api/admin/owner/events/[id]/resolve
 * Marca um evento local como resolvido — SOMENTE o dono.
 */
export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const owner = await requireOwner();
    if (!owner.ok) return owner.error;

    const resolved = await resolveSystemEvent(params.id, owner.userId);
    if (!resolved) return notFound("Evento não encontrado ou já resolvido.");

    return ok({ id: params.id, status: "resolved" });
  } catch (err) {
    return serverError("Erro ao resolver o evento", err);
  }
}
