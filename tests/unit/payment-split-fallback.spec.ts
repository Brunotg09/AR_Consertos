import { expect, test } from "@playwright/test";
import {
  createPaymentWithSplitFallback,
  type GatewayResponse,
} from "../../src/lib/mercadopago-payment";

const KEY = "chave-estavel-da-intencao";

function ok(body: unknown): GatewayResponse {
  return { ok: true, status: 201, body };
}

function fail(body: unknown): GatewayResponse {
  return { ok: false, status: 400, body };
}

test.describe("createPaymentWithSplitFallback", () => {
  test("sucesso com split: uma única chamada", async () => {
    const calls: string[] = [];
    const result = await createPaymentWithSplitFallback({
      payload: { split: [{ receiver_id: "1" }] },
      idempotencyKey: KEY,
      createImpl: async (_p, key) => {
        calls.push(key);
        return ok({ id: 1, status: "approved" });
      },
    });

    expect(result.ok).toBe(true);
    expect(result.usedFallback).toBe(false);
    expect(calls).toEqual([KEY]);
  });

  test("split falha: fallback usa a MESMA chave (sem cobrança dupla)", async () => {
    const keys: string[] = [];
    const payloads: Array<Record<string, unknown>> = [];

    const result = await createPaymentWithSplitFallback({
      payload: { transaction_amount: 100, split: [{ receiver_id: "1" }] },
      idempotencyKey: KEY,
      createImpl: async (payload, key) => {
        keys.push(key);
        payloads.push(payload);
        if (payload.split) return fail({ message: "receiver inválido" });
        return ok({ id: 99, status: "approved" });
      },
    });

    expect(keys).toEqual([KEY, KEY]);
    expect(result.ok).toBe(true);
    expect(result.usedFallback).toBe(true);
    expect(result.payment.id).toBe(99);
    expect(payloads[1].split).toBeUndefined();
  });

  test("fallback com sucesso devolve ok:true (não recusa após cobrar)", async () => {
    // Regressão do bug original: a resposta checava `res.ok` da PRIMEIRA
    // tentativa e devolvia "Pagamento recusado" mesmo com cobrança criada.
    const result = await createPaymentWithSplitFallback({
      payload: { split: [{}] },
      idempotencyKey: KEY,
      createImpl: async (payload) =>
        payload.split ? fail({ message: "split" }) : ok({ id: 7 }),
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe(201);
  });

  test("split falha e fallback falha: ok:false com o erro original", async () => {
    const result = await createPaymentWithSplitFallback({
      payload: { split: [{}] },
      idempotencyKey: KEY,
      createImpl: async (payload) =>
        payload.split
          ? fail({ message: "receiver inválido" })
          : fail({ message: "outro erro" }),
    });

    expect(result.ok).toBe(false);
    expect(result.usedFallback).toBe(true);
    expect(result.payment.message).toBe("receiver inválido");
  });

  test("sem split e falha: não tenta fallback", async () => {
    let calls = 0;
    const result = await createPaymentWithSplitFallback({
      payload: { transaction_amount: 50 },
      idempotencyKey: KEY,
      createImpl: async () => {
        calls += 1;
        return fail({ message: "recusado" });
      },
    });

    expect(calls).toBe(1);
    expect(result.ok).toBe(false);
    expect(result.usedFallback).toBe(false);
  });

  test("a primeira tentativa ter criado a cobrança não gera segunda cobrança", async () => {
    // Simula o comportamento do MP com idempotency key: mesma chave ->
    // devolve a cobrança já criada em vez de criar outra.
    const created: Array<{ key: string; id: number }> = [];
    let nextId = 1;

    const result = await createPaymentWithSplitFallback({
      payload: { transaction_amount: 100, split: [{}] },
      idempotencyKey: KEY,
      createImpl: async (payload, key) => {
        const existing = created.find((c) => c.key === key);
        if (existing) return ok({ id: existing.id, status: "approved" });

        const id = nextId++;
        created.push({ key, id });
        // Primeira tentativa: cobrança criada, mas resposta de erro.
        if (payload.split) return fail({ message: "timeout" });
        return ok({ id, status: "approved" });
      },
    });

    expect(created).toHaveLength(1);
    expect(result.ok).toBe(true);
    expect(result.payment.id).toBe(1);
  });
});
