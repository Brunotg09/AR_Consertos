import { expect, test } from "@playwright/test";
import {
  isCronAuthorized,
  runBillingDaily,
  type BillingCronDeps,
} from "../../src/lib/billing-cron";
import type { LifecycleDeps, SubscriptionSnapshot } from "../../src/lib/subscription-lifecycle";

/**
 * T11 — cron diário único (spec 5): ordem, idempotência, isolamento de
 * falhas e autenticação por CRON_SECRET.
 */

const NOW = new Date("2026-12-01T03:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function sub(overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    id: "sub-1",
    partner_id: "partner-1",
    plan_id: "plan-1",
    status: "active",
    mp_preapproval_id: "pre-1",
    promo_payments_count: 4,
    price_transition_pending: true,
    mp_transaction_amount: 34.99,
    grace_ends_at: null,
    expires_at: null,
    ...overrides,
  };
}

/** Estado mutável que espelha as consultas reais do cron. */
function makeStatefulCron(opts: { failPriceFor?: string } = {}) {
  const log: string[] = [];
  const subs: SubscriptionSnapshot[] = [
    sub({ id: "sub-price", price_transition_pending: true, promo_payments_count: 4 }),
    sub({
      id: "sub-grace",
      status: "grace_period",
      promo_payments_count: 2,
      price_transition_pending: false,
      grace_ends_at: new Date(NOW.getTime() - DAY_MS).toISOString(),
    }),
    sub({
      id: "sub-courtesy",
      mp_preapproval_id: null,
      promo_payments_count: 0,
      price_transition_pending: false,
      expires_at: new Date(NOW.getTime() - DAY_MS).toISOString(),
    }),
  ];

  const lifecycle: LifecycleDeps = {
    updatePrice: async (preapprovalId, amount) => {
      log.push(`put:${preapprovalId}:${amount}`);
      if (opts.failPriceFor && opts.failPriceFor === preapprovalId) {
        throw new Error("MP 503");
      }
      const target = subs.find((s) => s.mp_preapproval_id === preapprovalId);
      if (target) {
        target.mp_transaction_amount = amount;
        target.price_transition_pending = false;
      }
    },
    pauseRemote: async (preapprovalId) => {
      log.push(`pause:${preapprovalId}`);
    },
    updateSubscription: async (id, patch) => {
      log.push(`update:${id}`);
      const target = subs.find((s) => s.id === id);
      if (target) Object.assign(target, patch);
    },
    alertAdmin: async (message) => {
      log.push(`alert:${message.slice(0, 12)}`);
    },
    notifyPartner: async (_pid, _type, title) => {
      log.push(`notify:${title}`);
    },
  };

  const cron: BillingCronDeps = {
    lifecycle,
    listPriceTransitions: async () => {
      log.push("list:price");
      return subs.filter((s) => s.price_transition_pending && s.mp_preapproval_id);
    },
    listGraceExpired: async () => {
      log.push("list:grace");
      return subs.filter(
        (s) =>
          s.status === "grace_period" &&
          s.grace_ends_at != null &&
          new Date(s.grace_ends_at).getTime() < NOW.getTime()
      );
    },
    listCourtesyExpired: async () => {
      log.push("list:courtesy");
      return subs.filter(
        (s) =>
          (s.status === "active" || s.status === "grace_period") &&
          s.expires_at != null &&
          new Date(s.expires_at).getTime() < NOW.getTime()
      );
    },
    fullPriceFor: async () => 49.99,
  };

  return { cron, log, subs };
}

test.describe("runBillingDaily (T11)", () => {
  test("processa na ordem: preço → carência → cortesia", async () => {
    const { cron, log } = makeStatefulCron();

    const report = await runBillingDaily(cron, NOW);

    expect(Object.keys(report)).toEqual([
      "price_transitions",
      "grace_expiry",
      "courtesy_expiry",
    ]);
    const order = ["list:price", "list:grace", "list:courtesy"].map((step) =>
      log.indexOf(step)
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // e o PUT de preço acontece antes da lista de carência
    expect(log.indexOf("put:pre-1:49.99")).toBeLessThan(log.indexOf("list:grace"));
    expect(report.price_transitions[0].outcome).toBe("applied");
    expect(report.grace_expiry[0].outcome).toBe("applied");
    expect(report.courtesy_expiry[0].outcome).toBe("applied");
  });

  test("rodar 2× não produz efeito extra (idempotente)", async () => {
    const { cron, log, subs } = makeStatefulCron();

    await runBillingDaily(cron, NOW);
    const afterFirst = [...log];
    const countAfterFirst = log.length;

    await runBillingDaily(cron, NOW);

    // segunda rodada só listou (nada mais ficou elegível)
    expect(log.length).toBeGreaterThan(countAfterFirst);
    const secondRun = log.slice(countAfterFirst);
    expect(secondRun).toEqual(["list:price", "list:grace", "list:courtesy"]);
    // nenhum PUT/pausa/escrita repetida
    expect(afterFirst.filter((l) => l.startsWith("put:"))).toHaveLength(1);
    expect(subs.filter((s) => s.status === "paused")).toHaveLength(1);
    expect(subs.filter((s) => s.status === "expired")).toHaveLength(1);
  });

  test("falha em um item não impede os demais", async () => {
    const { cron, log } = makeStatefulCron({ failPriceFor: "pre-1" });

    const report = await runBillingDaily(cron, NOW);

    expect(report.price_transitions[0].outcome).toBe("pending"); // cron repete
    expect(report.grace_expiry[0].outcome).toBe("applied");
    expect(report.courtesy_expiry[0].outcome).toBe("applied");
    expect(log.some((l) => l.startsWith("pause:"))).toBe(true);
    expect(log.some((l) => l === "update:sub-courtesy")).toBe(true);
  });
});

test.describe("isCronAuthorized (T11)", () => {
  test("sem CRON_SECRET nada é autorizado", () => {
    expect(isCronAuthorized(null, undefined)).toBe(false);
    expect(isCronAuthorized("Bearer qualquercosa", undefined)).toBe(false);
  });

  test("só o Bearer correto passa", () => {
    expect(isCronAuthorized("Bearer segredo", "segredo")).toBe(true);
    expect(isCronAuthorized("Bearer errado", "segredo")).toBe(false);
    expect(isCronAuthorized(null, "segredo")).toBe(false);
    expect(isCronAuthorized("segredo", "segredo")).toBe(false); // sem Bearer
  });
});
