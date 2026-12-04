import { expect, test } from "@playwright/test";
import {
  buildExternalEventKey,
  mapPaymentStatus,
  resolveReversalAmount,
  sanitizePaymentPayload,
} from "../../src/lib/payment-event-mapper";

test.describe("mapPaymentStatus", () => {
  test("approved e rejected viram eventos de cobrança", () => {
    expect(mapPaymentStatus("approved")).toBe("approved");
    expect(mapPaymentStatus("rejected")).toBe("rejected");
  });

  test("refunded e partially_refunded viram reembolso", () => {
    expect(mapPaymentStatus("refunded")).toBe("refunded");
    expect(mapPaymentStatus("partially_refunded")).toBe("refunded");
  });

  test("partially_refunded sem valor reembolsado não gera evento", () => {
    expect(mapPaymentStatus("partially_refunded", { refundedAmount: 0 })).toBeNull();
    expect(mapPaymentStatus("partially_refunded", { refundedAmount: 10 })).toBe("refunded");
  });

  test("charged_back vira chargeback", () => {
    expect(mapPaymentStatus("charged_back")).toBe("chargeback");
    expect(mapPaymentStatus("chargeback")).toBe("chargeback");
  });

  test("status que não alteram saldo são ignorados", () => {
    for (const s of ["pending", "in_process", "authorized", "cancelled", "unknown", ""]) {
      expect(mapPaymentStatus(s)).toBeNull();
    }
  });

  test("aceita variação de caixa e espaços", () => {
    expect(mapPaymentStatus(" APPROVED ")).toBe("approved");
  });
});

test.describe("buildExternalEventKey", () => {
  const base = {
    notificationId: "notif-1",
    resourceId: "pay-1",
    topic: "payment",
    action: "payment.updated",
    status: "approved",
    amount: 34.99,
    dateLastUpdated: "2026-12-01T00:00:00Z",
  };

  test("notification id domina a chave (determinística)", () => {
    expect(buildExternalEventKey(base)).toBe("mp:notification:notif-1");
    expect(buildExternalEventKey(base)).toBe(buildExternalEventKey(base));
  });

  test("reenvio com date_last_updated diferente NÃO muda a chave", () => {
    const resent = { ...base, dateLastUpdated: "2026-12-01T03:00:00Z" };
    expect(buildExternalEventKey(resent)).toBe(buildExternalEventKey(base));
  });

  test("sem notification id usa o fingerprint canônico do recurso", () => {
    const key = buildExternalEventKey({ ...base, notificationId: null });
    expect(key).toBe(
      "mp:event:pay-1|payment|payment.updated|approved|34.99|2026-12-01T00:00:00Z"
    );
  });

  test("fingerprint muda com recurso, status, valor e atualização", () => {
    const original = buildExternalEventKey({ ...base, notificationId: null });
    expect(buildExternalEventKey({ ...base, notificationId: null, resourceId: "pay-2" })).not.toBe(original);
    expect(buildExternalEventKey({ ...base, notificationId: null, status: "rejected" })).not.toBe(original);
    expect(buildExternalEventKey({ ...base, notificationId: null, amount: 49.99 })).not.toBe(original);
    expect(
      buildExternalEventKey({ ...base, notificationId: null, dateLastUpdated: "2026-12-02T00:00:00Z" })
    ).not.toBe(original);
  });

  test("fingerprint ignora campos ausentes sem quebrar", () => {
    expect(
      buildExternalEventKey({ resourceId: "pay-1", topic: "payment" })
    ).toBe("mp:event:pay-1|payment||||");
  });
});

test.describe("resolveReversalAmount", () => {
  test("usa o valor informado, limitado ao saldo restante", () => {
    expect(resolveReversalAmount(30, 100)).toEqual({ amount: 30, needsReview: false });
    expect(resolveReversalAmount(150, 100)).toEqual({ amount: 100, needsReview: false });
  });

  test("chargeback sem amount reverte o saldo restante e sinaliza revisão", () => {
    expect(resolveReversalAmount(null, 80)).toEqual({ amount: 80, needsReview: true });
    expect(resolveReversalAmount(0, 80)).toEqual({ amount: 80, needsReview: true });
  });

  test("sem saldo restante não inventa valor", () => {
    expect(resolveReversalAmount(null, 0)).toEqual({ amount: 0, needsReview: true });
  });
});

test.describe("sanitizePaymentPayload", () => {
  test("mantém campos de conciliação e descarta PII/cartão/token", () => {
    const clean = sanitizePaymentPayload({
      id: 123,
      status: "approved",
      transaction_amount: 34.99,
      payment_method_id: "pix",
      metadata: { type: "service_order", service_order_id: "abc" },
      payer: { email: "cliente@example.com", identification: { number: "12345678900" } },
      card: { number: "4111111111111111", security_code: "123" },
      token: "tok_secret",
    });

    expect(clean.id).toBe(123);
    expect(clean.status).toBe("approved");
    expect(clean.transaction_amount).toBe(34.99);
    expect(clean.metadata).toEqual({ type: "service_order", service_order_id: "abc" });
    expect(clean.payer).toBeUndefined();
    expect(clean.card).toBeUndefined();
    expect(clean.token).toBeUndefined();
  });

  test("payload vazio não quebra", () => {
    expect(sanitizePaymentPayload(null)).toEqual({ source: "mercadopago" });
  });
});
