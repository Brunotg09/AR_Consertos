import { requireOwner } from "@/lib/owner-api";
import { ok, serverError } from "@/lib/partner-api-helpers";
import { fetchSentryIssues } from "@/lib/observability/sentry-query";
import { fetchGrafanaLogs } from "@/lib/observability/grafana-query";
import type { OwnerHealth } from "@/lib/owner-health";

/**
 * GET /api/admin/owner/health?range=24h
 * Status das integrações de observabilidade (Sentry + Grafana Cloud).
 * Falha externa retorna HTTP 200 com available=false (nunca 5xx):
 * o Painel deve continuar utilizável mesmo com as integrações fora do ar.
 */
export const dynamic = "force-dynamic";

const RETENTION = { sentry: 30, grafana: 14 } as const;

export async function GET() {
  try {
    const owner = await requireOwner();
    if (!owner.ok) return owner.error;

    const [sentry, grafana] = await Promise.all([
      fetchSentryIssues(),
      fetchGrafanaLogs(),
    ]);

    const health: OwnerHealth = {
      sentry: {
        available: sentry.available,
        retentionDays: RETENTION.sentry,
        issues: sentry.issues,
      },
      grafana: {
        available: grafana.available,
        retentionDays: RETENTION.grafana,
        logs: grafana.logs,
      },
    };
    return ok(health);
  } catch (err) {
    return serverError("Erro ao verificar integrações", err);
  }
}
