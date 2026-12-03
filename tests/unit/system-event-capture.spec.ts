import { expect, test } from "@playwright/test";
import { createOperationalEvent } from "../../src/lib/system-events";

test("cria evento com origem, severidade e rota", () => {
  const event = createOperationalEvent({
    source: "webhook",
    route: "/api/mercadopago/webhook",
    error: new Error("timeout"),
  });
  expect(event.source).toBe("webhook");
  expect(event.severity).toBe("error");
  expect(event.route).toBe("/api/mercadopago/webhook");
  expect(event.message).toContain("timeout");
});

test("normaliza erros desconhecidos sem expor stack", () => {
  const event = createOperationalEvent({
    source: "cron",
    route: "/api/cron/billing-daily",
    error: { message: "falha", stack: "stack com segredo" },
    severity: "critical",
  });
  expect(event.severity).toBe("critical");
  expect(JSON.stringify(event)).not.toContain("stack com segredo");
});
