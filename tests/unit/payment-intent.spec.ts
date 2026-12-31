import { expect, test } from "@playwright/test";
import {
  clearClientIntentId,
  createClientIntentId,
  getOrCreateClientIntentId,
  intentStorageKey,
  shouldReuseIntent,
} from "../../src/lib/payment-intent";
import {
  effectiveProductPrice,
  getAuthoritativeProductTotals,
} from "../../src/lib/mercadopago-payment";

/** sessionStorage falso para testar persistência sem navegador. */
function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

test.describe("createClientIntentId", () => {
  test("gera UUID v4 válido", () => {
    const id = createClientIntentId();
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });

  test("duas intenções são diferentes", () => {
    expect(createClientIntentId()).not.toBe(createClientIntentId());
  });
});

test.describe("persistência da intenção por alvo", () => {
  test("mesma intenção em retries: a chave NÃO muda", () => {
    const store = fakeStorage();
    const first = getOrCreateClientIntentId("service_order", "os-1", store);
    const retry = getOrCreateClientIntentId("service_order", "os-1", store);
    const reload = getOrCreateClientIntentId("service_order", "os-1", store);

    expect(retry).toBe(first);
    expect(reload).toBe(first);
  });

  test("alvos diferentes têm intenções diferentes", () => {
    const store = fakeStorage();
    const a = getOrCreateClientIntentId("service_order", "os-1", store);
    const b = getOrCreateClientIntentId("service_order", "os-2", store);
    const c = getOrCreateClientIntentId("order", "os-1", store);

    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  test("limpar a intenção permite nova cobrança futura", () => {
    const store = fakeStorage();
    const first = getOrCreateClientIntentId("order", "pedido-1", store);

    clearClientIntentId("order", "pedido-1", store);
    const second = getOrCreateClientIntentId("order", "pedido-1", store);

    expect(second).not.toBe(first);
  });

  test("sem storage não lança e devolve um id válido", () => {
    const id = getOrCreateClientIntentId("order", "x", undefined);
    expect(id).toMatch(/^[0-9a-f-]{36}$/i);
  });

  test("chave de storage é por tipo e alvo", () => {
    expect(intentStorageKey("order", "abc")).toBe("mp_intent:order:abc");
  });

  test("mesmo valor reutiliza a intenção (duplo clique/retry não cobra duas vezes)", () => {
    const store = fakeStorage();
    const first = getOrCreateClientIntentId("service_order", "os-9", store, 45.9);
    const second = getOrCreateClientIntentId("service_order", "os-9", store, 45.9);
    const centavos = getOrCreateClientIntentId("service_order", "os-9", store, 45.9);
    expect(second).toBe(first);
    expect(centavos).toBe(first);
  });

  test("mudar o valor da cobrança parcial gera nova intenção", () => {
    const store = fakeStorage();
    const first = getOrCreateClientIntentId("service_order", "os-9", store, 30);
    const second = getOrCreateClientIntentId("service_order", "os-9", store, 70);
    const retryNew = getOrCreateClientIntentId("service_order", "os-9", store, 70);

    expect(second).not.toBe(first);
    expect(retryNew).toBe(second);
    // O valor em centavos evita falso negativo por float (30.1 vs 30.10).
  });

  test("intenção antiga sem escopo de valor não é reaproveitada quando o valor é informado", () => {
    const store = fakeStorage();
    const legacy = getOrCreateClientIntentId("order", "pedido-2", store);
    const scoped = getOrCreateClientIntentId("order", "pedido-2", store, 99.9);
    expect(scoped).not.toBe(legacy);
    expect(store.map.get("mp_intent:order:pedido-2:amount")).toBe("9990");
  });

  test("limpar remove também a marcação de valor", () => {
    const store = fakeStorage();
    getOrCreateClientIntentId("order", "pedido-3", store, 10);
    expect(store.map.has("mp_intent:order:pedido-3:amount")).toBe(true);

    clearClientIntentId("order", "pedido-3", store);
    expect(store.map.has("mp_intent:order:pedido-3")).toBe(false);
    expect(store.map.has("mp_intent:order:pedido-3:amount")).toBe(false);

    const fresh = getOrCreateClientIntentId("order", "pedido-3", store, 10);
    expect(fresh).not.toBe("legacy");
  });

  test("métodos diferentes do MESMO alvo+valor têm intenções diferentes", () => {
    // Bug real (30/12): PIX e cartão compartilhavam a intenção e o MP
    // replayava o PIX pendente na cobrança do cartão (mesmo paymentId,
    // httpStatus 200) — o cartão APRO nunca era processado.
    const store = fakeStorage();
    const pix = getOrCreateClientIntentId("order", "pedido-m", store, 136, "pix");
    const card = getOrCreateClientIntentId(
      "order",
      "pedido-m",
      store,
      136,
      "credit_card"
    );
    const pixAgain = getOrCreateClientIntentId("order", "pedido-m", store, 136, "pix");

    expect(pix).not.toBe(card);
    expect(pixAgain).toBe(pix);
  });

  test("limpar remove as variações de método (pix/crédito/débito)", () => {
    const store = fakeStorage();
    getOrCreateClientIntentId("order", "pedido-n", store, 10, "pix");
    getOrCreateClientIntentId("order", "pedido-n", store, 10, "credit_card");
    getOrCreateClientIntentId("order", "pedido-n", store, 10, "debit_card");

    clearClientIntentId("order", "pedido-n", store);

    expect(store.map.has("mp_intent:order:pedido-n:pix")).toBe(false);
    expect(store.map.has("mp_intent:order:pedido-n:credit_card")).toBe(false);
    expect(store.map.has("mp_intent:order:pedido-n:debit_card:amount")).toBe(
      false
    );
  });
});

test.describe("effectiveProductPrice", () => {
  test("aplica o desconto e arredonda em 2 casas", () => {
    expect(effectiveProductPrice(68, 8)).toBe(62.56);
    expect(effectiveProductPrice(10, 33)).toBe(6.7);
    expect(effectiveProductPrice(68, 0)).toBe(68);
    expect(effectiveProductPrice(68, null)).toBe(68);
    expect(effectiveProductPrice(68, undefined)).toBe(68);
  });

  test("caso real: R$ 68 com 8% off × 2 = R$ 125,12 (não R$ 136,00)", () => {
    const unit = effectiveProductPrice(68, 8);
    expect(unit * 2).toBeCloseTo(125.12, 2);
  });
});

test.describe("shouldReuseIntent", () => {
  test("intenção aprovada com pagamento é reutilizada (não cobra de novo)", () => {
    expect(
      shouldReuseIntent({ status: "approved", mp_payment_id: "12345" })
    ).toBe(true);
  });

  test("aprovada sem mp_payment_id não é reutilizada", () => {
    expect(shouldReuseIntent({ status: "approved", mp_payment_id: null })).toBe(
      false
    );
  });

  test("processando/criada/recusada permitem nova tentativa", () => {
    for (const status of ["created", "processing", "rejected", "failed"]) {
      expect(
        shouldReuseIntent({ status, mp_payment_id: "123" })
      ).toBe(false);
    }
  });

  test("intenção nula não é reutilizada", () => {
    expect(shouldReuseIntent(null)).toBe(false);
  });
});

test.describe("getAuthoritativeProductTotals", () => {
  const prices = new Map([
    [1, 100],
    [2, 200],
  ]);

  test("soma com preço autoritativo", () => {
    const totals = getAuthoritativeProductTotals(
      [
        { item_id: 1, quantity: 1, amount_paid: 0 },
        { item_id: 2, quantity: 2, amount_paid: 0 },
      ],
      prices
    );
    expect(totals.total).toBe(500);
    expect(totals.remaining).toBe(500);
  });

  test("item pago_parcial NÃO é cobrado integralmente de novo (bug real)", () => {
    // Item de R$100 com R$60 já pagos: restante é R$40, não R$100.
    const totals = getAuthoritativeProductTotals(
      [{ item_id: 1, quantity: 1, amount_paid: 60, payment_status: "pago_parcial" }],
      prices
    );
    expect(totals.total).toBe(100);
    expect(totals.paid).toBe(60);
    expect(totals.remaining).toBe(40);
  });

  test("mistura de pago, parcial e pendente", () => {
    const totals = getAuthoritativeProductTotals(
      [
        { item_id: 1, quantity: 1, amount_paid: 100, payment_status: "pago" },
        { item_id: 1, quantity: 1, amount_paid: 40, payment_status: "pago_parcial" },
        { item_id: 2, quantity: 1, amount_paid: 0, payment_status: "pendente" },
      ],
      prices
    );
    // total 400, pago 140, restante 260
    expect(totals.total).toBe(400);
    expect(totals.paid).toBe(140);
    expect(totals.remaining).toBe(260);
  });

  test("amount_paid acima do total do item é limitado (não gera restante negativo)", () => {
    const totals = getAuthoritativeProductTotals(
      [{ item_id: 1, quantity: 1, amount_paid: 500 }],
      prices
    );
    expect(totals.remaining).toBe(0);
  });

  test("produto sem preço cadastrado não entra no total", () => {
    const totals = getAuthoritativeProductTotals(
      [{ item_id: 999, quantity: 3, amount_paid: 0 }],
      prices
    );
    expect(totals.total).toBe(0);
    expect(totals.remaining).toBe(0);
  });
});
