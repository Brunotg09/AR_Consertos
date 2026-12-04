import { expect, test } from "@playwright/test";
import {
  applyChargebackOnSubscription,
  type LifecycleDeps,
  type SubscriptionSnapshot,
} from "../../src/lib/subscription-lifecycle";
import { resolveReversalAmount } from "../../src/lib/payment-event-mapper";
import { applyReversalEffect } from "../../src/lib/payment-effects";
import { createFakeAdmin, type FakeDb } from "./helpers/fake-admin";

/**
 * T9 — chargeback (spec 4.6): assinatura → Básico + pausa remota;
 * pedido/OS → cancela só se não iniciou (estoque uma única vez);
 * amount ausente → saldo restante + flag de revisão.
 */

function makeSub(overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    id: "sub-1",
    partner_id: "partner-1",
    plan_id: "plan-1",
    status: "active",
    mp_preapproval_id: "pre-1",
    promo_payments_count: 2,
    price_transition_pending: false,
    mp_transaction_amount: 34.99,
    grace_ends_at: null,
    expires_at: null,
    ...overrides,
  };
}

interface Calls {
  pause: string[];
  updates: Record<string, unknown>[];
  alerts: unknown[];
  notifications: unknown[][];
}

function makeDeps(overrides: Partial<LifecycleDeps> = {}): {
  deps: LifecycleDeps;
  calls: Calls;
} {
  const calls: Calls = { pause: [], updates: [], alerts: [], notifications: [] };
  const deps: LifecycleDeps = {
    updatePrice: async () => undefined,
    pauseRemote: async (id) => {
      calls.pause.push(id);
    },
    updateSubscription: async (_id, patch) => {
      calls.updates.push(patch);
    },
    alertAdmin: async (...args) => {
      calls.alerts.push(args);
    },
    notifyPartner: async (...args) => {
      calls.notifications.push(args);
    },
    ...overrides,
  };
  return { deps, calls };
}

test.describe("chargeback de assinatura (T9)", () => {
  test("downgrade imediato: pausa no MP primeiro e grava status paused", async () => {
    const { deps, calls } = makeDeps();

    const result = await applyChargebackOnSubscription(makeSub(), deps);

    expect(result.outcome).toBe("applied");
    expect(calls.pause).toEqual(["pre-1"]);
    expect(calls.updates).toHaveLength(1);
    expect(calls.updates[0].status).toBe("paused"); // benefício Básico
    expect(calls.notifications).toHaveLength(1);
  });

  test("falha na pausa remota mantém o estado local e alerta (revisão manual)", async () => {
    const { deps, calls } = makeDeps({
      pauseRemote: async () => {
        throw new Error("MP 403");
      },
    });

    const result = await applyChargebackOnSubscription(makeSub(), deps);

    expect(result.outcome).toBe("failed");
    expect(calls.updates).toHaveLength(0);
    expect(calls.alerts).toHaveLength(1);
  });

  test("assinatura já inativa não é alterada", async () => {
    const { deps, calls } = makeDeps();

    const result = await applyChargebackOnSubscription(
      makeSub({ status: "cancelled" }),
      deps
    );

    expect(result.outcome).toBe("skipped");
    expect(calls.pause).toHaveLength(0);
    expect(calls.updates).toHaveLength(0);
  });
});

test.describe("chargeback sem amount no payload (T9)", () => {
  test("reverte apenas o saldo restante e sinaliza revisão", () => {
    expect(resolveReversalAmount(null, 80)).toEqual({ amount: 80, needsReview: true });
    expect(resolveReversalAmount(0, 80)).toEqual({ amount: 80, needsReview: true });
    // valor informado limitado ao saldo: nunca saldo negativo
    expect(resolveReversalAmount(500, 80)).toEqual({ amount: 80, needsReview: false });
    expect(resolveReversalAmount(null, 0)).toEqual({ amount: 0, needsReview: true });
  });
});

function osDb(status: string): FakeDb {
  return {
    service_orders: [
      {
        id: "os-1",
        status,
        partner_id: "partner-1",
        total: 100,
      },
    ],
    partner_notifications: [],
  };
}

test.describe("efeito operacional do chargeback (T9 = T8)", () => {
  test("OS não iniciada → cancela e notifica o parceiro", async () => {
    const admin = createFakeAdmin(osDb("pending"));

    const result = await applyReversalEffect(admin, "service_order", "os-1", "chargeback");

    expect(result.cancelled).toBe(true);
    expect(result.warning).toBeUndefined();
    expect(admin.db.service_orders![0].status).toBe("cancelled");
    expect(admin.db.partner_notifications).toHaveLength(1);
  });

  test("OS em andamento → só financeiro (não mexe no estado)", async () => {
    const admin = createFakeAdmin(osDb("in_progress"));

    const result = await applyReversalEffect(admin, "service_order", "os-1", "chargeback");

    expect(result.cancelled).toBe(false);
    expect(admin.db.service_orders![0].status).toBe("in_progress");
    expect(admin.db.partner_notifications).toHaveLength(0);
  });

  test("item não iniciado → cancela e devolve estoque uma única vez", async () => {
    const db: FakeDb = {
      order_items: [
        { id: 1, order_id: "o1", status: "pendente", item_type: "produto", product_id: 7, quantity: 2 },
      ],
    };
    const admin = createFakeAdmin(db);

    const first = await applyReversalEffect(admin, "order_item", "1", "chargeback");
    expect(first.cancelled).toBe(true);
    expect(admin.released).toEqual([[{ product_id: 7, qty: 2 }]]);

    // segundo evento/retry: item já cancelado → nada devolvido de novo
    const second = await applyReversalEffect(admin, "order_item", "1", "chargeback");
    expect(second.cancelled).toBe(false);
    expect(admin.released).toHaveLength(1);
  });

  test("pedido não iniciado → cancela pedido e devolve estoque só dos itens virgens", async () => {
    const db: FakeDb = {
      orders: [{ id: "o1", status: "pendente" }],
      order_items: [
        { id: 1, order_id: "o1", status: "pendente", item_type: "produto", product_id: 10, quantity: 1 },
        { id: 2, order_id: "o1", status: "cancelado", item_type: "produto", product_id: 11, quantity: 3 },
        { id: 3, order_id: "o1", status: "pendente", item_type: "servico", product_id: null, quantity: 1 },
      ],
    };
    const admin = createFakeAdmin(db);

    const result = await applyReversalEffect(admin, "order", "o1", "chargeback");

    expect(result.cancelled).toBe(true);
    expect(admin.db.orders![0].status).toBe("cancelado");
    // só o item de produto ainda ativo devolveu estoque (10); o cancelado (11) não
    expect(admin.released).toEqual([[{ product_id: 10, qty: 1 }]]);
    expect(db.order_items![1].status).toBe("cancelado"); // já estava
    expect(db.order_items![2].status).toBe("cancelado"); // serviço virou cancelado
  });

  test("falha no estoque vira aviso (não esconde o resultado financeiro)", async () => {
    const db: FakeDb = {
      order_items: [
        { id: 1, order_id: "o1", status: "pendente", item_type: "produto", product_id: 7, quantity: 1 },
      ],
    };
    const admin = createFakeAdmin(db, { failReleaseStock: true });

    const result = await applyReversalEffect(admin, "order_item", "1", "chargeback");

    expect(result.cancelled).toBe(false);
    expect(result.warning).toContain("estoque");
  });
});
