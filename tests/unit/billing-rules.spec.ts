import { expect, test } from "@playwright/test";
import {
  OFFER,
  GRACE_DAYS,
  assertRefundAmount,
  benefitFor,
  graceDeadline,
  graceExpired,
  nextPromoCount,
  paidBalance,
  paymentStateFor,
  priceTransitionDue,
} from "../../src/lib/billing-rules";

test.describe("OFFER (oferta de lançamento)", () => {
  test("valores da spec: 30 dias de trial, 34.99 promo, 49.99 cheio, 4 cobranças", () => {
    expect(OFFER.trialDays).toBe(30);
    expect(OFFER.promoPrice).toBe(34.99);
    expect(OFFER.fullPrice).toBe(49.99);
    expect(OFFER.promoPayments).toBe(4);
  });
});

test.describe("benefitFor", () => {
  test("active e grace_period mantêm Premium (carência não tira o acesso)", () => {
    expect(benefitFor("active")).toBe("premium");
    expect(benefitFor("grace_period")).toBe("premium");
  });

  test("pending, paused, cancelled e expired caem para o Básico", () => {
    expect(benefitFor("pending")).toBe("basico");
    expect(benefitFor("paused")).toBe("basico");
    expect(benefitFor("cancelled")).toBe("basico");
    expect(benefitFor("expired")).toBe("basico");
  });
});

test.describe("paidBalance", () => {
  test("normal: aprovado menos revertido", () => {
    expect(paidBalance({ approved: 80, reversed: 20, total: 100 })).toBe(60);
  });

  test("reversão maior que o aprovado limita a zero", () => {
    expect(paidBalance({ approved: 10, reversed: 50, total: 100 })).toBe(0);
  });

  test("saldo acima do total limita ao total", () => {
    expect(paidBalance({ approved: 150, reversed: 0, total: 100 })).toBe(100);
  });

  test("sem pagamento: zero", () => {
    expect(paidBalance({ approved: 0, reversed: 0, total: 100 })).toBe(0);
  });
});

test.describe("paymentStateFor", () => {
  test("pending quando nada foi pago (approved=0, reversed=0)", () => {
    expect(paymentStateFor({ approved: 0, reversed: 0, total: 100 })).toBe("pending");
  });

  test("paid quando o saldo cobre o total", () => {
    expect(paymentStateFor({ approved: 100, reversed: 0, total: 100 })).toBe("paid");
    // pago a mais também conta como pago
    expect(paymentStateFor({ approved: 120, reversed: 0, total: 100 })).toBe("paid");
  });

  test("partial para saldo intermediário", () => {
    expect(paymentStateFor({ approved: 40, reversed: 0, total: 100 })).toBe("partial");
  });

  test("refunded quando o saldo zera por reversão", () => {
    expect(paymentStateFor({ approved: 100, reversed: 100, total: 100 })).toBe("refunded");
    expect(paymentStateFor({ approved: 100, reversed: 150, total: 100 })).toBe("refunded");
  });

  test("parcial revertida permanece partial (não vira refunded)", () => {
    expect(paymentStateFor({ approved: 40, reversed: 10, total: 100 })).toBe("partial");
  });
});

test.describe("priceTransitionDue", () => {
  test("3 cobranças: ainda promocional", () => {
    expect(priceTransitionDue(3)).toBe(false);
  });

  test("4 cobranças: transição devida na 5ª", () => {
    expect(priceTransitionDue(4)).toBe(true);
  });

  test("5 cobranças: continua devida", () => {
    expect(priceTransitionDue(5)).toBe(true);
  });
});

test.describe("nextPromoCount", () => {
  test("approved incrementa", () => {
    expect(nextPromoCount(0, "approved")).toBe(1);
    expect(nextPromoCount(3, "approved")).toBe(4);
  });

  test("authorized, rejected e refunded não incrementam", () => {
    expect(nextPromoCount(2, "authorized")).toBe(2);
    expect(nextPromoCount(2, "rejected")).toBe(2);
    expect(nextPromoCount(2, "refunded")).toBe(2);
  });

  test("reenvio do mesmo evento não altera a contagem", () => {
    const once = nextPromoCount(0, "approved");
    // o ledger ignora reenvio por id; o que chega de novo não é approved novo
    expect(nextPromoCount(once, "authorized")).toBe(once);
  });

  test("nunca decrementa", () => {
    for (const type of ["authorized", "rejected", "refunded", "chargeback", "unknown"]) {
      expect(nextPromoCount(5, type)).toBe(5);
    }
  });
});

test.describe("graceDeadline", () => {
  test("primeira chamada fixa a data-limite", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const deadline = graceDeadline(null, now);
    expect(deadline.getTime()).toBe(now.getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000);
    expect(GRACE_DAYS).toBe(7);
  });

  test("chamadas posteriores nunca prorrogam", () => {
    const first = new Date("2026-12-08T12:00:00Z");
    const later = new Date("2026-12-10T12:00:00Z");
    expect(graceDeadline(first, later).getTime()).toBe(first.getTime());
  });
});

test.describe("graceExpired", () => {
  const deadline = new Date("2026-12-08T12:00:00Z");

  test("antes do limite: não expirou", () => {
    expect(graceExpired(deadline, new Date("2026-12-07T12:00:00Z"))).toBe(false);
  });

  test("exato no limite: ainda não expirou", () => {
    expect(graceExpired(deadline, new Date(deadline.getTime()))).toBe(false);
  });

  test("depois do limite: expirou (downgrade devido)", () => {
    expect(graceExpired(deadline, new Date(deadline.getTime() + 1))).toBe(true);
  });

  test("sem carência ativa: nunca expira", () => {
    expect(graceExpired(null, new Date())).toBe(false);
  });
});

test.describe("assertRefundAmount", () => {
  test("aceita valor até o saldo pago (inclusive igual)", () => {
    expect(() => assertRefundAmount(10, 100)).not.toThrow();
    expect(() => assertRefundAmount(100, 100)).not.toThrow();
  });

  test("rejeita acima do saldo pago", () => {
    expect(() => assertRefundAmount(100.01, 100)).toThrow();
    expect(() => assertRefundAmount(1, 0)).toThrow();
  });

  test("rejeita zero e negativo", () => {
    expect(() => assertRefundAmount(0, 100)).toThrow();
    expect(() => assertRefundAmount(-10, 100)).toThrow();
  });
});
