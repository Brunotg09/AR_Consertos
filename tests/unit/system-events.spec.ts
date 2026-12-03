import { expect, test } from "@playwright/test";
import { sanitizeSystemEvent } from "../../src/lib/system-events";

test("remove segredos e normaliza evento", () => {
  const result = sanitizeSystemEvent({
    source: "webhook",
    severity: "critical",
    message: "Falha no webhook",
    route: "/api/mercadopago/webhook",
    context: {
      authorization: "Bearer secret",
      password: "123",
      token: "abc",
      card_number: "4111111111111111",
      partner_id: "p-1",
    },
    occurredAt: "2026-12-03T12:00:00.000Z",
  });

  expect(result.source).toBe("webhook");
  expect(result.severity).toBe("critical");
  expect(result.route).toBe("/api/mercadopago/webhook");
  expect(result.context?.partner_id).toBe("p-1");
  expect(JSON.stringify(result)).not.toContain("secret");
  expect(JSON.stringify(result)).not.toContain("4111111111111111");
});

test("rejeita valores inválidos com fail-closed", () => {
  expect(() => sanitizeSystemEvent(null)).toThrow();
  expect(() => sanitizeSystemEvent({ source: "invalid", severity: "error", message: "x" })).toThrow();
});
