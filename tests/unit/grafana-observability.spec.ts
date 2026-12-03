import { expect, test } from "@playwright/test";
import { buildGrafanaAuthHeader, shouldEnableGrafana } from "../../src/lib/observability/grafana";
import { fetchSentryIssues } from "../../src/lib/observability/sentry-query";
import { fetchGrafanaLogs } from "../../src/lib/observability/grafana-query";

test("Grafana fica desabilitado sem endpoint ou credenciais", () => {
  expect(shouldEnableGrafana({ endpoint: "", username: "u", password: "p" })).toBe(false);
  expect(shouldEnableGrafana({ endpoint: "https://otlp.example", username: "", password: "" })).toBe(false);
  expect(shouldEnableGrafana({ endpoint: "https://otlp.example", username: "u", password: "p" })).toBe(true);
});

test("header Basic é gerado sem expor senha no retorno", () => {
  const header = buildGrafanaAuthHeader("user", "password");
  expect(header.startsWith("Basic ")).toBe(true);
  expect(header).not.toContain("password");
});

test("respostas externas são normalizadas sem lançar erro", async () => {
  const sentry = await fetchSentryIssues({
    config: { apiUrl: "https://sentry.io/api/0", org: "org", project: "project", token: "token" },
    fetchImpl: async () =>
      ({
        ok: true,
        json: async () => [
          {
            id: "1",
            title: "Erro",
            level: "error",
            count: "2",
            lastSeen: "2026-12-03T12:00:00Z",
            permalink: "https://sentry.io/1",
          },
        ],
      }) as unknown as Response,
  });
  const grafana = await fetchGrafanaLogs({
    config: { url: "https://grafana.example", endpoint: "", username: "u", password: "p" },
    fetchImpl: async () =>
      ({
        ok: true,
        json: async () => ({
          data: {
            result: [
              { values: [["1764792000000000000", '{"level":"error","message":"Falha"}']] },
            ],
          },
        }),
      }) as unknown as Response,
  });
  expect(sentry.available).toBe(true);
  expect(sentry.issues[0].title).toBe("Erro");
  expect(sentry.issues[0].count).toBe(2);
  expect(grafana.available).toBe(true);
  expect(grafana.logs[0].message).toBe("Falha");
  expect(grafana.logs[0].level).toBe("error");
});

test("falha externa retorna available false sem lançar", async () => {
  const sentry = await fetchSentryIssues({
    config: { apiUrl: "https://sentry.io/api/0", org: "org", project: "project", token: "token" },
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  const grafana = await fetchGrafanaLogs({
    config: { url: "https://grafana.example", endpoint: "", username: "u", password: "p" },
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  expect(sentry).toEqual({ available: false, issues: [] });
  expect(grafana).toEqual({ available: false, logs: [] });
});
