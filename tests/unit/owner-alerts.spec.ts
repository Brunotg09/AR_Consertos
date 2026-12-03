import { expect, test } from "@playwright/test";
import { buildOwnerAlertPayload } from "../../src/lib/observability/alerts";

test("payload de alerta não inclui segredos", () => {
  const payload = buildOwnerAlertPayload({
    title: "Webhook falhou",
    message: "Mercado Pago devolveu 500",
    severity: "critical",
    url: "/private/painel",
    context: { authorization: "Bearer abc" },
  });
  expect(payload.title).toBe("Webhook falhou");
  expect(JSON.stringify(payload)).not.toContain("Bearer abc");
});

test("limita tamanho das mensagens de alerta", () => {
  const payload = buildOwnerAlertPayload({
    title: "x".repeat(500),
    message: "y".repeat(1000),
    severity: "error",
    url: "/private/painel",
  });
  expect(payload.title.length).toBeLessThanOrEqual(120);
  expect(payload.message.length).toBeLessThanOrEqual(500);
});
