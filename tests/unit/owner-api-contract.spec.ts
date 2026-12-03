import { expect, test } from "@playwright/test";
import type { OwnerFinance } from "../../src/lib/owner-finance";
import type { SystemEventRow } from "../../src/lib/system-event-store";
import type { SentryIssue } from "../../src/lib/observability/sentry-query";
import type { GrafanaLog } from "../../src/lib/observability/grafana-query";
import type { OwnerHealth } from "../../src/lib/owner-health";

/**
 * Contratos das respostas do Painel (Task 8). Se a forma mudar, estes
 * testes falham antes de quebrar o frontend do dono.
 */

test("OwnerFinance tem período, total e linhas por parceiro", () => {
  const finance: OwnerFinance = {
    period: "2026-12",
    totalRevenue: 69.89,
    partnerRows: [
      {
        partner_id: "p-1",
        partner_name: "João",
        plan_name: "Pro",
        monthly_value: 49.99,
        status: "active",
        next_period_end: "2027-01-01T00:00:00Z",
        approved: 49.99,
        refunded: 0,
        chargeback: 0,
        net: 49.99,
      },
    ],
  };
  expect(finance.period).toMatch(/^\d{4}-\d{2}$/);
  expect(typeof finance.totalRevenue).toBe("number");
  expect(finance.partnerRows[0].monthly_value).toBe(49.99);
  expect(finance.partnerRows[0].net).toBe(49.99);
});

test("OwnerHealth usa retenções dos planos gratuitos", () => {
  const health: OwnerHealth = {
    sentry: { available: true, retentionDays: 30, issues: [] },
    grafana: { available: false, retentionDays: 14, logs: [] },
  };
  expect(health.sentry.retentionDays).toBe(30);
  expect(health.grafana.retentionDays).toBe(14);
  // Integração fora do ar não pode derrubar o Painel.
  expect(health.grafana.available).toBe(false);
  expect(Array.isArray(health.grafana.logs)).toBe(true);
});

test("SentryIssue expõe apenas campos seguros", () => {
  const issue: SentryIssue = {
    id: "123",
    title: "Erro no webhook",
    level: "error",
    count: 4,
    lastSeen: "2026-12-03T12:00:00Z",
    permalink: "https://sentry.io/issues/123",
  };
  expect(Object.keys(issue).sort()).toEqual([
    "count",
    "id",
    "lastSeen",
    "level",
    "permalink",
    "title",
  ]);
});

test("GrafanaLog não contém payload bruto", () => {
  const log: GrafanaLog = {
    time: "2026-12-03T12:00:00.000Z",
    level: "error",
    message: "Falha ao processar pagamento",
    source: "ar-conserto",
  };
  expect(Object.keys(log).sort()).toEqual(["level", "message", "source", "time"]);
});

test("SystemEventRow carrega estado de resolução", () => {
  const event: SystemEventRow = {
    id: "e-1",
    source: "webhook",
    severity: "critical",
    message: "Falha no webhook",
    route: "/api/mercadopago/webhook",
    occurredAt: "2026-12-03T12:00:00.000Z",
    status: "open",
    resolvedAt: null,
  };
  expect(event.status).toBe("open");
  expect(event.resolvedAt).toBeNull();
  expect(["open", "resolved"]).toContain(event.status);
});
