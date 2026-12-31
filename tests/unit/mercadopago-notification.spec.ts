import { expect, test } from "@playwright/test";
import { resolveMercadoPagoNotificationUrl } from "../../src/lib/mercadopago-notification";

test.describe("resolveMercadoPagoNotificationUrl", () => {
  test("usa MP_WEBHOOK_URL quando é HTTPS público e preserva o path", () => {
    expect(
      resolveMercadoPagoNotificationUrl({
        configured: "https://api.arconsertos.com.br/hooks/mp",
        requestUrl: "http://localhost:3000/api/mercadopago/pay",
      })
    ).toBe("https://api.arconsertos.com.br/hooks/mp");
  });

  test("MP_WEBHOOK_URL sem path ganha o path padrão do webhook", () => {
    expect(
      resolveMercadoPagoNotificationUrl({
        configured: "https://arconsertos.vercel.app",
      })
    ).toBe("https://arconsertos.vercel.app/api/mercadopago/webhook");
  });

  test("ignora MP_WEBHOOK_URL HTTP ou localhost", () => {
    expect(
      resolveMercadoPagoNotificationUrl({
        configured: "http://localhost:3000/api/mercadopago/webhook",
      })
    ).toBeNull();
    expect(
      resolveMercadoPagoNotificationUrl({
        configured: "https://localhost/api/mercadopago/webhook",
      })
    ).toBeNull();
    expect(
      resolveMercadoPagoNotificationUrl({
        configured: "http://meusite.com/api/mercadopago/webhook",
      })
    ).toBeNull();
  });

  test("em produção na Vercel prefere VERCEL_PROJECT_PRODUCTION_URL", () => {
    expect(
      resolveMercadoPagoNotificationUrl({
        configured: "http://localhost:3000/x",
        vercelProductionUrl: "arconsertos.com.br",
        vercelUrl: "ar-consertos-abc123.vercel.app",
        vercelEnv: "production",
      })
    ).toBe("https://arconsertos.com.br/api/mercadopago/webhook");
  });

  test("em preview na Vercel usa o deployment atual (envs de teste)", () => {
    expect(
      resolveMercadoPagoNotificationUrl({
        vercelProductionUrl: "arconsertos.com.br",
        vercelUrl: "ar-consertos-preview-xyz.vercel.app",
        vercelEnv: "preview",
      })
    ).toBe("https://ar-consertos-preview-xyz.vercel.app/api/mercadopago/webhook");
  });

  test("usa forwarded host/proto somente quando proto é https", () => {
    expect(
      resolveMercadoPagoNotificationUrl({
        forwardedProto: "https",
        forwardedHost: "pay.arconsertos.com.br, proxy.internal",
      })
    ).toBe("https://pay.arconsertos.com.br/api/mercadopago/webhook");

    expect(
      resolveMercadoPagoNotificationUrl({
        forwardedProto: "http",
        forwardedHost: "localhost:3000",
      })
    ).toBeNull();
  });

  test("aceita a URL da requisição somente se for HTTPS", () => {
    expect(
      resolveMercadoPagoNotificationUrl({
        requestUrl: "https://arconsertos.com.br/api/mercadopago/pay",
      })
    ).toBe("https://arconsertos.com.br/api/mercadopago/webhook");

    expect(
      resolveMercadoPagoNotificationUrl({
        requestUrl: "http://localhost:3000/api/mercadopago/pay",
      })
    ).toBeNull();
  });

  test("ambiente local sem túnel retorna null (PIX criado sem notification_url)", () => {
    expect(
      resolveMercadoPagoNotificationUrl({
        configured: undefined,
        vercelProductionUrl: undefined,
        vercelUrl: undefined,
        vercelEnv: "development",
        forwardedProto: "http",
        forwardedHost: "localhost:3000",
        requestUrl: "http://localhost:3000/api/mercadopago/pay",
      })
    ).toBeNull();
  });
});
