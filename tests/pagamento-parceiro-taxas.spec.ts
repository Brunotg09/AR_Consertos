import { test, expect } from "@playwright/test";
import { getPartnerPlatformFeePct } from "../src/lib/partner-plan";

test.describe("Regras de Comissão e Taxas de Pagamento por Plano", () => {
  test("Plano Básico deve ter taxa de comissão de 10.0%", () => {
    expect(getPartnerPlatformFeePct("basico")).toBe(10.0);
    expect(getPartnerPlatformFeePct(null)).toBe(10.0);
    expect(getPartnerPlatformFeePct(undefined)).toBe(10.0);
  });

  test("Plano Premium e Cortesia devem ter taxa reduzida de 4.49%", () => {
    expect(getPartnerPlatformFeePct("premium")).toBe(4.49);
    expect(getPartnerPlatformFeePct("cortesia")).toBe(4.49);
  });

  test("Cálculo de split da comissão para serviço próprio", () => {
    const valorServico = 500.0; // R$ 500,00
    const taxaBasico = getPartnerPlatformFeePct("basico"); // 10%
    const taxaPremium = getPartnerPlatformFeePct("premium"); // 4.49%

    // No Básico
    const comissaoBasico = Math.round(valorServico * (taxaBasico / 100) * 100) / 100;
    const liquidoParceiroBasico = Math.round((valorServico - comissaoBasico) * 100) / 100;
    expect(comissaoBasico).toBe(50.0);
    expect(liquidoParceiroBasico).toBe(450.0);

    // No Premium (4.49%)
    const comissaoPremium = Math.round(valorServico * (taxaPremium / 100) * 100) / 100;
    const liquidoParceiroPremium = Math.round((valorServico - comissaoPremium) * 100) / 100;
    expect(comissaoPremium).toBe(22.45);
    expect(liquidoParceiroPremium).toBe(477.55);
  });
});
