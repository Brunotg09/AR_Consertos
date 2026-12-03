import { createAdminSupabase } from "@/lib/supabase-admin";
import { sendPushToUsers } from "@/lib/push-server";
import { pushTemplates } from "@/lib/push-templates";
import type { SystemEventSeverity } from "@/lib/system-events";

export interface OwnerAlertInput {
  title: string;
  message: string;
  severity: SystemEventSeverity;
  url?: string;
  context?: Record<string, unknown>;
}

export interface OwnerAlertPayload {
  title: string;
  message: string;
  url: string;
  severity: "info" | "warn" | "error";
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

/** Monta um payload mínimo, sem contexto bruto nem segredos. */
export function buildOwnerAlertPayload(input: OwnerAlertInput): OwnerAlertPayload {
  return {
    title: truncate(input.title.trim() || "Alerta do sistema", 120),
    message: truncate(input.message.trim() || "Verifique o Painel do proprietário.", 500),
    url: input.url?.startsWith("/") ? input.url : "/private/painel",
    severity: input.severity === "critical" || input.severity === "error"
      ? "error"
      : input.severity === "warning"
        ? "warn"
        : "info",
  };
}

/** Envia push somente aos dispositivos dos usuários com papel owner. */
export async function sendOwnerPushAlert(input: OwnerAlertInput): Promise<number> {
  try {
    const admin = createAdminSupabase();
    if (!admin) return 0;

    const { data: owners, error } = await admin
      .from("user_roles")
      .select("user_id")
      .eq("role", "owner");
    if (error || !owners?.length) return 0;

    const userIds = Array.from(new Set(owners.map((row) => row.user_id).filter(Boolean)));
    const payload = buildOwnerAlertPayload(input);
    return await sendPushToUsers(userIds, pushTemplates.admin_alert(payload));
  } catch {
    return 0;
  }
}
