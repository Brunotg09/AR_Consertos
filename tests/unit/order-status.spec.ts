import { expect, test } from "@playwright/test";
import {
  canCompleteOrder,
  getItemRemaining,
  getRemainingOrderTotal,
  isOrderPayable,
  isPaymentStatusPaid,
  isPaymentStatusPartial,
  mapItemStatusToServiceStatus,
  mapServiceStatusToItemStatus,
  resolvePaymentOutcome,
} from "../../src/lib/order-status";

test.describe("isPaymentStatusPaid / isPaymentStatusPartial", () => {
  test("reconhece pago nos dois idiomas (item em PT, OS em EN)", () => {
    expect(isPaymentStatusPaid("pago")).toBe(true);
    expect(isPaymentStatusPaid("paid")).toBe(true);
    expect(isPaymentStatusPaid("pendente")).toBe(false);
    expect(isPaymentStatusPaid("pending")).toBe(false);
    expect(isPaymentStatusPaid(null)).toBe(false);
    expect(isPaymentStatusPaid(undefined)).toBe(false);
  });

  test("reconhece parcial nos dois idiomas", () => {
    expect(isPaymentStatusPartial("pago_parcial")).toBe(true);
    expect(isPaymentStatusPartial("partial")).toBe(true);
    expect(isPaymentStatusPartial("pago")).toBe(false);
    expect(isPaymentStatusPartial("paid")).toBe(false);
    expect(isPaymentStatusPartial("cancelado")).toBe(false);
  });
});

test.describe("mapServiceStatusToItemStatus", () => {
  test("converte inglês (OS) para português (item) sem estourar o CHECK", () => {
    expect(mapServiceStatusToItemStatus("paid")).toBe("pago");
    expect(mapServiceStatusToItemStatus("partial")).toBe("pago_parcial");
    expect(mapServiceStatusToItemStatus("pending")).toBe("pendente");
    expect(mapServiceStatusToItemStatus("refunded")).toBe("cancelado");
  });

  test("nunca devolve valor fora do CHECK de order_items", () => {
    const permitidos = new Set([
      "pendente",
      "pago_parcial",
      "pago",
      "cancelado",
    ]);
    for (const s of ["paid", "partial", "pending", "refunded", null, undefined, "qualquer"]) {
      expect(permitidos.has(mapServiceStatusToItemStatus(s))).toBe(true);
    }
  });

  test("desconhecido cai para pendente (não marca como pago)", () => {
    expect(mapServiceStatusToItemStatus("qualquer-coisa")).toBe("pendente");
    expect(mapServiceStatusToItemStatus(null)).toBe("pendente");
  });

  test("conversão inversa", () => {
    expect(mapItemStatusToServiceStatus("pago")).toBe("paid");
    expect(mapItemStatusToServiceStatus("pago_parcial")).toBe("partial");
    expect(mapItemStatusToServiceStatus("pendente")).toBe("pending");
  });
});

test.describe("restante com pagamentos parciais", () => {
  test("getItemRemaining desconta o que já foi pago", () => {
    expect(
      getItemRemaining({ price: 100, quantity: 1, amount_paid: 40 })
    ).toBe(60);
  });

  test("getItemRemaining respeita quantidade", () => {
    expect(
      getItemRemaining({ price: 50, quantity: 2, amount_paid: 30 })
    ).toBe(70);
  });

  test("nunca fica negativo mesmo com amount_paid maior que o total", () => {
    expect(
      getItemRemaining({ price: 100, quantity: 1, amount_paid: 250 })
    ).toBe(0);
  });

  test("getRemainingOrderTotal inclui parciais", () => {
    const items = [
      { price: 100, quantity: 1, amount_paid: 100 },
      { price: 100, quantity: 1, amount_paid: 40 },
      { price: 200, quantity: 1, amount_paid: 0 },
    ];
    // 0 + 60 + 200
    expect(getRemainingOrderTotal(items)).toBe(260);
  });

  test("isOrderPayable é falso quando tudo está quitado", () => {
    expect(
      isOrderPayable([{ price: 100, quantity: 1, amount_paid: 100 }])
    ).toBe(false);
    expect(
      isOrderPayable([{ price: 100, quantity: 1, amount_paid: 40 }])
    ).toBe(true);
  });
});

test.describe("canCompleteOrder", () => {
  test("bloqueia conclusão com produto por pagar", () => {
    expect(
      canCompleteOrder([
        {
          item_type: "produto",
          payment_status: "pendente",
          status: "pendente",
        },
      ])
    ).toBe(false);
  });

  test("permite concluir quando o produto está pago", () => {
    expect(
      canCompleteOrder([
        { item_type: "produto", payment_status: "pago", status: "pendente" },
      ])
    ).toBe(true);
  });

  test("permite concluir com produto entregue mesmo sem status pago", () => {
    expect(
      canCompleteOrder([
        { item_type: "produto", payment_status: "pendente", status: "entregue" },
      ])
    ).toBe(true);
  });

  test("serviço pendente não bloqueia (regra é sobre produto)", () => {
    expect(
      canCompleteOrder([
        { item_type: "servico", payment_status: "pendente", status: "pendente" },
      ])
    ).toBe(true);
  });
});

test.describe("resolvePaymentOutcome", () => {
  test("HTTP 2xx com status approved é aprovado", () => {
    expect(
      resolvePaymentOutcome({ httpOk: true, status: "approved" })
    ).toBe("approved");
  });

  test("HTTP 201 com status pending NÃO é aprovado (regressão do bug)", () => {
    expect(resolvePaymentOutcome({ httpOk: true, status: "pending" })).toBe(
      "pending"
    );
    expect(
      resolvePaymentOutcome({ httpOk: true, status: "in_process" })
    ).toBe("pending");
  });

  test("status ausente com 2xx não é tratado como aprovado", () => {
    expect(resolvePaymentOutcome({ httpOk: true, status: null })).toBe(
      "pending"
    );
    expect(resolvePaymentOutcome({ httpOk: true })).toBe("pending");
  });

  test("rejeição e chargeback são recusados", () => {
    expect(
      resolvePaymentOutcome({ httpOk: true, status: "rejected" })
    ).toBe("rejected");
    expect(
      resolvePaymentOutcome({ httpOk: true, status: "charged_back" })
    ).toBe("rejected");
  });

  test("erro HTTP é recusado mesmo com status approved no corpo", () => {
    expect(
      resolvePaymentOutcome({ httpOk: false, status: "approved" })
    ).toBe("rejected");
  });
});
