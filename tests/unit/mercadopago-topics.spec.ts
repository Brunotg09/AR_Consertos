import { expect, test } from "@playwright/test";
import {
  resolveMercadoPagoResource,
} from "../../src/lib/mercadopago-topics";

test.describe("resolveMercadoPagoResource", () => {
  test("resolve payment para /v1/payments", () => {
    expect(
      resolveMercadoPagoResource({
        topic: "payment",
        dataId: "123456",
        action: "payment.updated",
      })
    ).toBe("/v1/payments/123456");
  });

  test("resolve preapproval e subscription_preapproval para /v1/preapprovals", () => {
    expect(
      resolveMercadoPagoResource({
        topic: "preapproval",
        dataId: "abc-pre",
        action: "preapproval.updated",
      })
    ).toBe("/v1/preapprovals/abc-pre");
    expect(
      resolveMercadoPagoResource({
        topic: "subscription_preapproval",
        dataId: "abc-pre",
        action: "updated",
      })
    ).toBe("/v1/preapprovals/abc-pre");
  });

  test("resolve subscription_authorized_payment para /authorized_payments", () => {
    expect(
      resolveMercadoPagoResource({
        topic: "subscription_authorized_payment",
        dataId: "777",
        action: "authorized_payment.created",
      })
    ).toBe("/authorized_payments/777");
  });

  test("retorna null para tópico desconhecido ou id ausente", () => {
    expect(
      resolveMercadoPagoResource({
        topic: "merchant_order",
        dataId: "1",
        action: "x",
      })
    ).toBeNull();
    expect(
      resolveMercadoPagoResource({
        topic: "payment",
        dataId: "",
        action: "payment.created",
      })
    ).toBeNull();
    expect(
      resolveMercadoPagoResource({
        topic: null,
        dataId: "1",
        action: null,
      })
    ).toBeNull();
  });

  test("retorna null para id com caracteres não permitidos", () => {
    expect(
      resolveMercadoPagoResource({
        topic: "payment",
        dataId: "../admin/secret",
        action: "payment.created",
      })
    ).toBeNull();
    expect(
      resolveMercadoPagoResource({
        topic: "payment",
        dataId: "123;DROP",
        action: "payment.created",
      })
    ).toBeNull();
  });

  test("extrai dataId do corpo quando não informado diretamente", () => {
    expect(
      resolveMercadoPagoResource({
        topic: "payment",
        dataId: null,
        action: null,
        body: { data: { id: "998877" } },
      })
    ).toBe("/v1/payments/998877");
  });
});
