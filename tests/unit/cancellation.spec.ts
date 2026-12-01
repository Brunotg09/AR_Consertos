import { expect, test } from "@playwright/test";
import {
  decideSubscriptionCancellation,
  isSubscriptionInactive,
  MP_PREAPPROVAL_CANCEL_STATUS,
} from "../../src/lib/subscription-cancel";

test.describe("grafia do status de cancelamento", () => {
  test("é 'cancelled' com dois L (valor que a API do MP aceita)", () => {
    // Trocar para "canceled" faria o PUT ser rejeitado e a cobrança
    // continuaria ativa. O webhook do projeto trata 'cancelled'.
    expect(MP_PREAPPROVAL_CANCEL_STATUS).toBe("cancelled");
  });
});

test.describe("decideSubscriptionCancellation", () => {
  test("MP confirmou: cancela localmente", () => {
    expect(
      decideSubscriptionCancellation({ hasPreapproval: true, mpOk: true })
    ).toEqual({ cancel: true });
  });

  test("MP recusou: NÃO cancela localmente (bug do cancelamento fantasma)", () => {
    const decision = decideSubscriptionCancellation({
      hasPreapproval: true,
      mpOk: false,
    });

    expect(decision.cancel).toBe(false);
    expect(decision.status).toBe(502);
    expect(decision.reason).toContain("Nada foi alterado");
  });

  test("sem preapproval não há nada a cancelar remotamente", () => {
    expect(
      decideSubscriptionCancellation({ hasPreapproval: false, mpOk: false })
    ).toEqual({ cancel: true });
  });
});

test.describe("isSubscriptionInactive", () => {
  test("reconhece estados inativos", () => {
    expect(isSubscriptionInactive("cancelled")).toBe(true);
    expect(isSubscriptionInactive("canceled")).toBe(true);
    expect(isSubscriptionInactive("expired")).toBe(true);
    expect(isSubscriptionInactive("paused")).toBe(true);
  });

  test("ativa não é inativa", () => {
    expect(isSubscriptionInactive("active")).toBe(false);
    expect(isSubscriptionInactive(null)).toBe(false);
  });
});
