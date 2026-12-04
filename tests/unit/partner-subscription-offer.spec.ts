import { expect, test } from "@playwright/test";
import {
  buildPreapprovalOffer,
  decideSubscribe,
} from "../../src/lib/partner-subscription-offer";

test.describe("buildPreapprovalOffer", () => {
  test("elegível: preço promocional e 30 dias grátis", () => {
    expect(
      buildPreapprovalOffer({ eligible: true, normalPrice: 49.99, promoPrice: 34.99 })
    ).toEqual({ transactionAmount: 34.99, freeTrialDays: 30 });
  });

  test("inegível: preço cheio e sem trial (spec 4.2)", () => {
    expect(
      buildPreapprovalOffer({ eligible: false, normalPrice: 49.99, promoPrice: 34.99 })
    ).toEqual({ transactionAmount: 49.99, freeTrialDays: null });
  });

  test("a oferta nunca vira trial sem preço promocional", () => {
    const offer = buildPreapprovalOffer({
      eligible: true,
      normalPrice: 59.9,
      promoPrice: 49.9,
    });
    expect(offer.transactionAmount).toBe(49.9);
    expect(offer.freeTrialDays).toBe(30);

    const plain = buildPreapprovalOffer({
      eligible: false,
      normalPrice: 59.9,
      promoPrice: 49.9,
    });
    expect(plain.freeTrialDays).toBeNull();
  });
});

test.describe("decideSubscribe — nunca dois preapprovals vigentes", () => {
  test("sem assinatura vigente → cria nova", () => {
    expect(decideSubscribe(null)).toBe("new");
    expect(decideSubscribe(undefined)).toBe("new");
  });

  test("pending troca o checkout abandonado (replace)", () => {
    expect(
      decideSubscribe({ status: "pending", mp_preapproval_id: "pre-1" })
    ).toBe("replace");
  });

  test("active e grace_period são conflito — não se assina por cima", () => {
    expect(decideSubscribe({ status: "active", mp_preapproval_id: "pre-2" })).toBe(
      "conflict"
    );
    expect(
      decideSubscribe({ status: "grace_period", mp_preapproval_id: "pre-3" })
    ).toBe("conflict");
  });

  test("estados históricos (cancelled/paused/expired) não bloqueiam", () => {
    expect(decideSubscribe({ status: "cancelled" })).toBe("new");
    expect(decideSubscribe({ status: "paused" })).toBe("new");
    expect(decideSubscribe({ status: "expired" })).toBe("new");
  });
});
