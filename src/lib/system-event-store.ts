import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  createOperationalEvent,
  type OperationalEventInput,
  type SanitizedSystemEvent,
} from "@/lib/system-events";

/**
 * Persistência dos eventos locais da central do proprietário.
 * Somente servidor (service_role). Nunca lança para o chamador.
 */

export interface SystemEventRow extends SanitizedSystemEvent {
  id: string;
  status: "open" | "resolved";
  resolvedAt: string | null;
}

export interface SystemEventFilters {
  status?: string;
  severity?: string;
  source?: string;
  limit?: number;
}

const VALID_STATUS = new Set(["open", "resolved"]);
const VALID_SEVERITY = new Set(["info", "warning", "error", "critical"]);
const VALID_SOURCE = new Set(["api", "webhook", "cron", "payment", "push", "ui"]);
const MAX_LIMIT = 100;

export function buildSystemEventFilters(filters: SystemEventFilters): Required<
  Omit<SystemEventFilters, "status" | "severity" | "source">
> & { status?: string; severity?: string; source?: string } {
  const limit =
    typeof filters.limit === "number" && Number.isFinite(filters.limit)
      ? Math.min(Math.max(Math.trunc(filters.limit), 1), MAX_LIMIT)
      : MAX_LIMIT;

  return {
    ...(filters.status && VALID_STATUS.has(filters.status) ? { status: filters.status } : {}),
    ...(filters.severity && VALID_SEVERITY.has(filters.severity)
      ? { severity: filters.severity }
      : {}),
    ...(filters.source && VALID_SOURCE.has(filters.source) ? { source: filters.source } : {}),
    limit,
  };
}

interface RawRow {
  id: string;
  source: string;
  severity: string;
  message: string;
  route: string | null;
  external_id: string | null;
  context: Record<string, unknown> | null;
  status: string;
  created_at: string;
  resolved_at: string | null;
}

function toRow(raw: RawRow): SystemEventRow {
  return {
    id: raw.id,
    source: raw.source as SystemEventRow["source"],
    severity: raw.severity as SystemEventRow["severity"],
    message: raw.message,
    ...(raw.route ? { route: raw.route } : {}),
    ...(raw.external_id ? { externalId: raw.external_id } : {}),
    ...(raw.context ? { context: raw.context } : {}),
    occurredAt: raw.created_at,
    status: raw.status === "resolved" ? "resolved" : "open",
    resolvedAt: raw.resolved_at,
  };
}

export async function recordSystemEvent(event: SanitizedSystemEvent): Promise<void> {
  try {
    const admin = createAdminSupabase();
    if (!admin) return;
    await admin.from("system_events").insert({
      source: event.source,
      severity: event.severity,
      message: event.message,
      route: event.route ?? null,
      external_id: event.externalId ?? null,
      context: event.context ?? null,
      created_at: event.occurredAt,
    });
  } catch {
    // Best-effort: falha de telemetria nunca afeta o fluxo principal.
  }
}

export async function listSystemEvents(
  filters: SystemEventFilters = {}
): Promise<SystemEventRow[]> {
  const admin = createAdminSupabase();
  if (!admin) return [];

  const f = buildSystemEventFilters(filters);
  let query = admin
    .from("system_events")
    .select(
      "id, source, severity, message, route, external_id, context, status, created_at, resolved_at"
    )
    .order("created_at", { ascending: false })
    .limit(f.limit);

  if (f.status) query = query.eq("status", f.status);
  if (f.severity) query = query.eq("severity", f.severity);
  if (f.source) query = query.eq("source", f.source);

  const { data, error } = await query;
  if (error || !data) return [];
  return (data as RawRow[]).map(toRow);
}

export async function resolveSystemEvent(
  id: string,
  actorUserId: string
): Promise<boolean> {
  const admin = createAdminSupabase();
  if (!admin) return false;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return false;
  }

  const { data, error } = await admin
    .from("system_events")
    .update({ status: "resolved", resolved_at: new Date().toISOString(), resolved_by: actorUserId })
    .eq("id", id)
    .eq("status", "open")
    .select("id");

  if (error || !data || data.length === 0) return false;
  return true;
}

/**
 * Reporta um erro operacional para o Painel, Sentry e Grafana.
 * Best-effort: nunca lança e nunca altera a resposta da rota chamadora.
 */
export async function reportOperationalError(input: OperationalEventInput): Promise<void> {
  try {
    const event = createOperationalEvent(input);
    await recordSystemEvent(event);

    try {
      const { sendGrafanaLog } = await import("@/lib/observability/telemetry");
      await sendGrafanaLog(event);
    } catch {
      // Grafana indisponível não afeta o fluxo principal.
    }

    if (process.env.SENTRY_DSN) {
      try {
        const Sentry = await import("@sentry/nextjs");
        Sentry.captureException(input.error);
      } catch {
        // Sentry indisponível não afeta o fluxo principal.
      }
    }
  } catch {
    // Telemetria nunca pode derrubar a operação.
  }
}
