import { expect, test } from "@playwright/test";
import { resolveMercadoPagoPayerEmail } from "../../src/lib/mercadopago-payment";

test.describe("resolveMercadoPagoPayerEmail", () => {
  test("usa o e-mail real do usuário logado (funciona em TEST e produção)", () => {
    expect(resolveMercadoPagoPayerEmail("cliente@gmail.com")).toBe(
      "cliente@gmail.com"
    );
  });

  test("nunca envia @testuser.com: conta real + credencial TEST recusa com erro MP 2034", () => {
    expect(resolveMercadoPagoPayerEmail("alguem@testuser.com")).toBe(
      "pagamento@arconsertos.com.br"
    );
  });

  test("fallback institucional quando o e-mail está ausente ou vazio", () => {
    expect(resolveMercadoPagoPayerEmail(null)).toBe(
      "pagamento@arconsertos.com.br"
    );
    expect(resolveMercadoPagoPayerEmail("   ")).toBe(
      "pagamento@arconsertos.com.br"
    );
  });
});
