import { expect, test } from "@playwright/test";
import {
  detectBrand,
  formatCardNumber,
  formatExpiry,
  resolvePaymentMethodId,
} from "../../src/lib/mercadopago-client";

const mixedResults = {
  getPaymentMethods: async () => ({
    results: [
      { id: "visa", payment_type_id: "credit_card" },
      { id: "master", payment_type_id: "credit_card" },
      { id: "debvisa", payment_type_id: "debit_card" },
      { id: "debmaster", payment_type_id: "debit_card" },
    ],
  }),
};

test.describe("resolvePaymentMethodId", () => {
  test("crédito escolhe o payment_method_id de crédito do BIN", async () => {
    await expect(
      resolvePaymentMethodId(mixedResults, "4509953566233704", "credit_card")
    ).resolves.toBe("visa");
  });

  test("débito escolhe o payment_method_id de débito (não reutiliza crédito)", async () => {
    await expect(
      resolvePaymentMethodId(mixedResults, "5031755734530604", "debit_card")
    ).resolves.toBe("debmaster");
  });

  test("sem tipo informado mantém o primeiro resultado (compatibilidade)", async () => {
    await expect(
      resolvePaymentMethodId(mixedResults, "4509953566233704")
    ).resolves.toBe("visa");
  });

  test("quando a consulta falha usa fallback local coerente com o tipo", async () => {
    const failing = {
      getPaymentMethods: async () => {
        throw new Error("network");
      },
    };
    await expect(
      resolvePaymentMethodId(failing, "4509953566233704", "credit_card")
    ).resolves.toBe("visa");
    await expect(
      resolvePaymentMethodId(failing, "5031755734530604", "debit_card")
    ).resolves.toBe("debmaster");
  });

  test("débito com lista sem tipo de débito não devolve crédito por engano", async () => {
    const creditOnly = {
      getPaymentMethods: async () => ({
        results: [{ id: "visa", payment_type_id: "credit_card" }],
      }),
    };
    await expect(
      resolvePaymentMethodId(creditOnly, "4509953566233704", "debit_card")
    ).resolves.toBe("debvisa");
  });
});

test.describe("helpers de cartão", () => {
  test("detectBrand identifica bandeiras principais", () => {
    expect(detectBrand("4509 9535 6623 3704")).toBe("visa");
    expect(detectBrand("5031 7557 3453 0604")).toBe("master");
    expect(detectBrand("5480 8328 0103 3311")).toBe("master");
    expect(detectBrand("5067 7667 8388 8311")).toBe("elo");
    expect(detectBrand("6062 8212 3456 7890")).toBe("hipercard");
  });

  test("débito Elo de teste resolve debelo e não cai em crédito", async () => {
    const mixed = {
      getPaymentMethods: async () => ({
        results: [
          { id: "elo", payment_type_id: "credit_card" },
          { id: "debelo", payment_type_id: "debit_card" },
        ],
      }),
    };
    await expect(
      resolvePaymentMethodId(mixed, "5067766783888311", "debit_card")
    ).resolves.toBe("debelo");
  });

  test("formatadores de número e validade", () => {
    expect(formatCardNumber("4509953566233704")).toBe("4509 9535 6623 3704");
    expect(formatExpiry("1229")).toBe("12/29");
    expect(formatExpiry("12")).toBe("12");
  });
});
