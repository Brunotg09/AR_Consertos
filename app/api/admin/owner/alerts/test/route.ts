import { requireOwner } from "@/lib/owner-api";
import { ok, serverError } from "@/lib/partner-api-helpers";
import { sendOwnerPushAlert } from "@/lib/observability/alerts";

/**
 * POST /api/admin/owner/alerts/test
 * Envia um push de teste somente para os dispositivos do proprietário.
 */
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const owner = await requireOwner();
    if (!owner.ok) return owner.error;

    const sent = await sendOwnerPushAlert({
      title: "Teste de alerta do Painel",
      message: "Se você recebeu esta notificação, os alertas do proprietário estão funcionando.",
      severity: "info",
      url: "/private/painel",
    });

    return ok({ sent });
  } catch (err) {
    return serverError("Erro ao enviar alerta de teste", err);
  }
}
