import { expect, test } from "@playwright/test";
import {
  sumPartnerSubscriptionRevenue,
  buildOwnerFinance,
} from "../../src/lib/owner-finance";

test("líquido considera aprovado menos estorno menos chargeback", () => {
  const result = sumPartnerSubscriptionRevenue([
    {
      target_type: "partner_subscription",
      target_id: "sub-1",
      event_type: "approved",
      amount: 49.99,
      occurred_at: "2026-12-01T00:00:00Z",
    },
    {
      target_type: "partner_subscription",
      target_id: "sub-1",
      event_type: "approved",
      amount: 49.99,
      occurred_at: "2026-12-02T00:00:00Z",
    },
    {
      target_type: "partner_subscription",
      target_id: "sub-1",
      event_type: "refunded",
      amount: 49.99,
      occurred_at: "2026-12-03T00:00:00Z",
    },
    {
      target_type: "partner_subscription",
      target_id: "sub-1",
      event_type: "chargeback",
      amount: 49.99,
      occurred_at: "2026-12-03T00:00:00Z",
    },
  ]);
  expect(result.approved).toBeCloseTo(99.98, 2);
  expect(result.refunded).toBeCloseTo(49.99, 2);
  expect(result.chargeback).toBeCloseTo(49.99, 2);
  expect(result.net).toBeCloseTo(0, 2);
});

test("eventos de outros alvos são ignorados pelo resumo da assinatura", () => {
  const result = sumPartnerSubscriptionRevenue([
    {
      event_type: "approved",
      amount: 100,
      target_type: "order",
      target_id: "order-1",
      occurred_at: "2026-12-01T00:00:00Z",
    },
  ]);
  expect(result.net).toBe(0);
});

test("monta o financeiro por parceiro com valores individuais", () => {
  const finance = buildOwnerFinance({
    period: "2026-12",
    subscriptions: [
      {
        id: "sub-1",
        partner_id: "p-1",
        plan_id: "plan-1",
        status: "active",
        current_period_end: "2027-01-01T00:00:00Z",
      },
      {
        id: "sub-2",
        partner_id: "p-2",
        plan_id: "plan-2",
        status: "past_due",
        current_period_end: null,
      },
    ],
    plans: [
      { id: "plan-1", name: "Pro", price_monthly: 49.99 },
      { id: "plan-2", name: "Básico", price_monthly: 19.9 },
    ],
    partners: [
      { id: "p-1", full_name: "João" },
      { id: "p-2", full_name: "Maria" },
    ],
    events: [
      {
        target_type: "partner_subscription",
        target_id: "sub-1",
        event_type: "approved",
        amount: 49.99,
        occurred_at: "2026-12-01T00:00:00Z",
      },
      {
        target_type: "partner_subscription",
        target_id: "sub-2",
        event_type: "approved",
        amount: 19.9,
        occurred_at: "2026-12-02T00:00:00Z",
      },
      {
        target_type: "partner_subscription",
        target_id: "sub-2",
        event_type: "refunded",
        amount: 19.9,
        occurred_at: "2026-12-03T00:00:00Z",
      },
    ],
  });

  expect(finance.period).toBe("2026-12");
  expect(finance.totalRevenue).toBeCloseTo(49.99, 2);
  expect(finance.partnerRows).toHaveLength(2);

  const joao = finance.partnerRows.find((r) => r.partner_id === "p-1");
  expect(joao?.partner_name).toBe("João");
  expect(joao?.plan_name).toBe("Pro");
  expect(joao?.monthly_value).toBe(49.99);
  expect(joao?.status).toBe("active");
  expect(joao?.net).toBeCloseTo(49.99, 2);

  const maria = finance.partnerRows.find((r) => r.partner_id === "p-2");
  expect(maria?.plan_name).toBe("Básico");
  expect(maria?.approved).toBeCloseTo(19.9, 2);
  expect(maria?.refunded).toBeCloseTo(19.9, 2);
  expect(maria?.net).toBeCloseTo(0, 2);
  expect(maria?.next_period_end).toBeNull();
});

test("financeiro sem dados retorna estrutura vazia", () => {
  const finance = buildOwnerFinance({
    period: "2026-12",
    subscriptions: [],
    plans: [],
    partners: [],
    events: [],
  });
  expect(finance.totalRevenue).toBe(0);
  expect(finance.partnerRows).toEqual([]);
});
