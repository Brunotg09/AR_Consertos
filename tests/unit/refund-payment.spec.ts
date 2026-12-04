import { expect, test } from "@playwright/test";
import {
  executeRefund,
  refundIdempotencyKey,
  validateRefundRequest,
  type RefundDeps,
} from "../../src/lib/refund-payment";

/**
 * T8 — reembolso administrativo (spec 4.5): validação, remote-first e
 * idempotência de duplo clique.
 */

interface State {
  balance: number;
  mpPaymentId: string | null;
  mpFails?: boolean;
}

interface Calls {
  mp: { paymentId: string; amount: number; key: string }[];
  events: Record<string, unknown>[];
  effects: { targetType: string; targetId: string; reason: string }[];
}

function makeDeps(state: State): { deps: RefundDeps; calls: Calls; state: State } {
  const calls: Calls = { mp: [], events: [], effects: [] };

  const deps: RefundDeps = {
    getBalance: async () => state.balance,
    getMpPaymentId: async () => state.mpPaymentId,
    createRefund: async (paymentId, amount, idempotencyKey) => {
      calls.mp.push({ paymentId, amount, key: idempotencyKey });
      if (state.mpFails) throw new Error("MP 400: refunded");
      state.balance = Math.max(state.balance - amount, 0);
      return { id: `refund-${calls.mp.length}` };
    },
    recordEvent: async (input) => {
      calls.events.push({ ...input });
    },
    applyEffect: async (targetType, targetId, reason) => {
      calls.effects.push({ targetType, targetId, reason });
      return { cancelled: true, stockRestoredItems: 1 };
    },
  };

  return { deps, calls, state };
}

const VALID_UUID = "6f1d8b3a-2c1e-4a6f-9b7d-1c2e3f4a5b6c";
const baseRequest = {
  targetType: "order" as const,
  targetId: "order-1",
  amount: 30,
  reason: "cliente desistiu",
  clientRefundId: VALID_UUID,
};

test.describe("validateRefundRequest (T8)", () => {
  test("aceita requisição válida", () => {
    const result = validateRefundRequest(baseRequest);
    expect(result.ok).toBe(true);
  });

  test("rejeita alvo, motivo curto, uuid inválido e valor não numérico", () => {
    expect(validateRefundRequest({ ...baseRequest, targetType: "x" as never }).ok).toBe(false);
    expect(validateRefundRequest({ ...baseRequest, reason: "ab" }).ok).toBe(false);
    expect(validateRefundRequest({ ...baseRequest, clientRefundId: "abc" }).ok).toBe(false);
    expect(validateRefundRequest({ ...baseRequest, amount: Number("x") }).ok).toBe(false);
    expect(validateRefundRequest(null).ok).toBe(false);
  });

  test("chave de idempotência é determinística por alvo + uuid", () => {
    expect(refundIdempotencyKey(baseRequest)).toBe(`refund:order:order-1:${VALID_UUID}`);
    expect(refundIdempotencyKey(baseRequest)).toBe(refundIdempotencyKey(baseRequest));
    expect(refundIdempotencyKey({ ...baseRequest, targetId: "order-2" })).not.toBe(
      refundIdempotencyKey(baseRequest)
    );
  });
});

test.describe("executeRefund (T8)", () => {
  test("valor acima do saldo é rejeitado SEM tocar MP nem banco", async () => {
    const { deps, calls } = makeDeps({ balance: 50, mpPaymentId: "pay-1" });

    const outcome = await executeRefund({ ...baseRequest, amount: 80 }, deps);

    expect(outcome.status).toBe(400);
    expect(calls.mp).toHaveLength(0);
    expect(calls.events).toHaveLength(0);
    expect(calls.effects).toHaveLength(0);
  });

  test("falha no MP ⇒ nenhuma escrita local (502)", async () => {
    const { deps, calls } = makeDeps({
      balance: 100,
      mpPaymentId: "pay-1",
      mpFails: true,
    });

    const outcome = await executeRefund(baseRequest, deps);

    expect(outcome.status).toBe(502);
    expect(calls.mp).toHaveLength(1);
    expect(calls.events).toHaveLength(0);
    expect(calls.effects).toHaveLength(0);
  });

  test("sucesso: registra evento com refund_id e aplica efeito operacional", async () => {
    const { deps, calls } = makeDeps({ balance: 100, mpPaymentId: "pay-1" });

    const outcome = await executeRefund(baseRequest, deps);

    expect(outcome.status).toBe(200);
    expect(calls.mp[0]).toEqual({
      paymentId: "pay-1",
      amount: 30,
      key: `refund:order:order-1:${VALID_UUID}`,
    });
    expect(calls.events).toHaveLength(1);
    expect(calls.events[0].refundId).toBe("refund-1");
    expect(calls.events[0].reason).toBe("cliente desistiu");
    expect(calls.effects).toHaveLength(1);
    expect(outcome.body.balance_after).toBe(70);
  });

  test("parciais múltiplos somam até o limite e depois param", async () => {
    const { deps } = makeDeps({ balance: 50, mpPaymentId: "pay-1" });

    const first = await executeRefund({ ...baseRequest, amount: 30 }, deps);
    expect(first.status).toBe(200);

    const second = await executeRefund(
      { ...baseRequest, amount: 20, clientRefundId: "7b2f0a1e-9c3d-4f21-8a44-0d1c2b3a4e5f" },
      deps
    );
    expect(second.status).toBe(200);

    const third = await executeRefund(
      { ...baseRequest, amount: 1, clientRefundId: "9c3b1a2d-8e4f-4a10-9b55-1e2d3c4b5a6f" },
      deps
    );
    expect(third.status).toBe(400); // saldo zerado
  });

  test("duplo clique usa a MESMA chave de idempotência", async () => {
    const { deps, calls } = makeDeps({ balance: 100, mpPaymentId: "pay-1" });

    await executeRefund(baseRequest, deps);
    await executeRefund(baseRequest, deps);

    expect(calls.mp).toHaveLength(2);
    expect(calls.mp[1].key).toBe(calls.mp[0].key); // MP deduplica
  });

  test("sem pagamento no MP para o alvo ⇒ 409, nada de refund", async () => {
    const { deps, calls } = makeDeps({ balance: 100, mpPaymentId: null });

    const outcome = await executeRefund(baseRequest, deps);

    expect(outcome.status).toBe(409);
    expect(calls.mp).toHaveLength(0);
    expect(calls.events).toHaveLength(0);
  });

  test("reembolso de parcela de assinatura NÃO aplica efeito de plano (4.5.7)", async () => {
    const { deps, calls } = makeDeps({ balance: 34.99, mpPaymentId: "pay-1" });

    const outcome = await executeRefund(
      { ...baseRequest, targetType: "partner_subscription", targetId: "sub-1" },
      deps
    );

    expect(outcome.status).toBe(200);
    expect(calls.events).toHaveLength(1);
    expect(calls.effects).toHaveLength(0); // plano intocado
  });
});
