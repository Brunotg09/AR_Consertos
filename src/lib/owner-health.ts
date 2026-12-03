import type { SentryIssue } from "@/lib/observability/sentry-query";
import type { GrafanaLog } from "@/lib/observability/grafana-query";

/**
 * Forma da resposta de GET /api/admin/owner/health.
 * Retenções = limites dos planos gratuitos (Sentry Developer 30 dias,
 * Grafana Cloud Free 14 dias).
 */
export interface OwnerHealth {
  sentry: { available: boolean; retentionDays: 30; issues: SentryIssue[] };
  grafana: { available: boolean; retentionDays: 14; logs: GrafanaLog[] };
}
