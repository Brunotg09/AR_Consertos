import { expect, test } from "@playwright/test";
import {
  runPriceTransition,
  type LifecycleDeps,
  type SubscriptionSnapshot,
} from "../../src/lib/subscription-lifecycle";
import { OFFER } from "../../src/lib/billing-rules";

/**
 * T6 — preço promocional e transição na 5ª cobrança (spec 4.3).
 */

function makeSub(overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    id: "sub-1",
    partner_id: "partner-1",
    plan_id: "plan-1",
    status: "active",
    mp_preapproval_id: "pre-1",
    promo_payments_count: 4,
    price_transition_pending: true,
    mp_transaction_amount: 34.99,
    grace_ends_at: null,
    expires_at: null,
    ...overrides,
  };
}

interface Calls {
  put: { preapprovalId: string; amount: number; key: string }[];
  updates: { id: string; patch: Record<string, unknown> }[];
  notifications: unknown[][];
}

function makeDeps(overrides: Partial<LifecycleDeps> = {}): {
  deps: LifecycleDeps;
  calls: Calls;
} {
  const calls: Calls = { put: [], updates: [], notifications: [] };
  const deps: LifecycleDeps = {
    updatePrice: async (preapprovalId, amount, key) => {
      calls.put.push({ preapprovalId, amount, key });
    },
    pauseRemote: async () => undefined,
    updateSubscription: async (id, patch) => {
      calls.updates.push({ id, patch });
    },
    notifyPartner: async (...args) => {
      calls.notifications.push(args);
    },
    alertAdmin: async () => undefined,
    ...overrides,
  };
  return { deps, calls };
}

test.describe("runPriceTransition (T6)", () => {
  test("4ª aprovação dispara o PUT para o preço cheio", async () => {
    const { deps, calls } = makeDeps();
    const result = await runPriceTransition(makeSub(), 49.99, deps);

    expect(result.outcome).toBe("applied");
    expect(calls.put).toHaveLength(1);
    expect(calls.put[0].preapprovalId).toBe("pre-1");
    expect(calls.put[0].amount).toBe(49.99);
  });

  test("PUT falho deixa a transição pendente e não muda valor local", async () => {
    const { deps, calls } = makeDeps({
      updatePrice: async () => {
        throw new Error("MP 503");
      },
    });

    const result = await runPriceTransition(
      makeSub({ price_transition_pending: false }),
      49.99,
      deps
    );

    expect(result.outcome).toBe("pending");
    // Nenhum valor local muda: só a FLAG de pendência (nunca o preço).
    expect(calls.updates).toHaveLength(1);
    expect(calls.updates[0].patch.price_transition_pending).toBe(true);
    expect(calls.updates[0].patch.mp_transaction_amount).toBeUndefined();
    // e nada de notificação de "promoção encerrada" antes da confirmação
    expect(calls.notifications).toHaveLength(0);
  });

  test("PUT sucesso limpa a pendência e grava o valor confirmado", async () => {
    const { deps, calls } = makeDeps();

    const result = await runPriceTransition(
      makeSub({ price_transition_pending: false }),
      49.99,
      deps
    );

    expect(result.outcome).toBe("applied");
    expect(calls.updates[0].patch.price_transition_pending).toBe(false);
    expect(calls.updates[0].patch.mp_transaction_amount).toBe(49.99);
    expect(calls.notifications).toHaveLength(1);
  });

  test("reenvio/repetição não chama o MP de novo (idempotente)", async () => {
    const { deps, calls } = makeDeps();
    const sub = makeSub({
      price_transition_pending: false,
      promo_payments_count: 4,
      mp_transaction_amount: 49.99,
    });

    const result = await runPriceTransition(sub, 49.99, deps);
    expect(result.outcome).toBe("skipped");
    expect(calls.put).toHaveLength(0);
    expect(calls.updates).toHaveLength(0);
  });

  test("5ª usa exatamente o preço cheio da oferta", async () => {
    expect(OFFER.fullPrice).toBe(49.99);
    expect(OFFER.promoPrice).toBe(34.99);

    const { deps, calls } = makeDeps();
    await runPriceTransition(makeSub({ mp_transaction_amount: 34.99 }), OFFER.fullPrice, deps);
    expect(calls.put[0].amount).toBe(49.99);
  });

  test("contagem abaixo da 4ª e sem pendência não dispara PUT", async () => {
    const { deps, calls } = makeDeps();
    const result = await runPriceTransition(
      makeSub({ promo_payments_count: 3, price_transition_pending: false }),
      49.99,
      deps
    );

    expect(result.outcome).toBe("skipped");
    expect(calls.put).toHaveLength(0);
  });

  test("assinatura sem preapproval no MP não tenta preço", async () => {
    const { deps, calls } = makeDeps();
    const result = await runPriceTransition(
      makeSub({ mp_preapproval_id: null }),
      49.99,
      deps
    );

    expect(result.outcome).toBe("skipped");
    expect(calls.put).toHaveLength(0);
  });
});
