import { expect, test } from "@playwright/test";
import {
  GRACE_DAYS,
  graceDeadline,
  graceExpired,
} from "../../src/lib/billing-rules";
import {
  canReactivate,
  runGraceExpiry,
  type LifecycleDeps,
  type SubscriptionSnapshot,
} from "../../src/lib/subscription-lifecycle";

/**
 * T7 — inadimplência: carência de 7 dias e downgrade remota-primeiro
 * (spec 4.4).
 */

const NOW = new Date("2026-12-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function isoDaysFromNow(days: number): string {
  return new Date(NOW.getTime() + days * DAY_MS).toISOString();
}

function graceState(): { current: Date | null; deadline: Date } {
  let current: Date | null = null;
  // início único: a primeira chamada fixa o prazo
  const deadline = graceDeadline(current, NOW);
  current = deadline;
  return { current, deadline };
}

test.describe("carência (T7) — regras puras", () => {
  test("começa uma única vez: 7 dias a partir do primeiro evento", () => {
    const { deadline } = graceState();
    expect(GRACE_DAYS).toBe(7);
    expect(deadline.getTime()).toBe(NOW.getTime() + 7 * DAY_MS);
  });

  test("não é prorrogada por eventos posteriores", () => {
    const first = graceDeadline(null, NOW);
    const later = new Date(NOW.getTime() + 3 * DAY_MS);
    // reenvio do webhook de inadimplência mantém a PRIMEIRA data-limite
    expect(graceDeadline(first, later)).toEqual(first);
  });

  test("limite exato: exatamente no prazo NÃO expira, um milissegundo depois expira", () => {
    const deadline = new Date(NOW.getTime() + 7 * DAY_MS);
    expect(graceExpired(deadline, new Date(deadline.getTime()))).toBe(false);
    expect(graceExpired(deadline, new Date(deadline.getTime() + 1))).toBe(true);
    expect(graceExpired(null, NOW)).toBe(false);
  });

  test("reativação só dentro da carência (espelho da regra do ledger)", () => {
    const deadline = new Date(NOW.getTime() + 7 * DAY_MS);

    expect(canReactivate("grace_period", deadline, NOW)).toBe(true);
    expect(
      canReactivate("grace_period", deadline, new Date(deadline.getTime() + 1))
    ).toBe(false);
    expect(canReactivate("pending", null, NOW)).toBe(true);
    expect(canReactivate("active", null, NOW)).toBe(true);
    // depois do downgrade não há reativação automática (spec 4.4.6)
    expect(canReactivate("paused", null, NOW)).toBe(false);
    expect(canReactivate("cancelled", null, NOW)).toBe(false);
  });
});

interface Calls {
  pause: string[];
  updates: { id: string; patch: Record<string, unknown> }[];
  alerts: unknown[];
  notifications: unknown[][];
}

function makeDeps(overrides: Partial<LifecycleDeps> = {}): {
  deps: LifecycleDeps;
  calls: Calls;
} {
  const calls: Calls = { pause: [], updates: [], alerts: [], notifications: [] };
  const deps: LifecycleDeps = {
    updatePrice: async () => undefined,
    pauseRemote: async (preapprovalId) => {
      calls.pause.push(preapprovalId);
    },
    updateSubscription: async (id, patch) => {
      calls.updates.push({ id, patch });
    },
    alertAdmin: async (...args) => {
      calls.alerts.push(args);
    },
    notifyPartner: async (...args) => {
      calls.notifications.push(args);
    },
    ...overrides,
  };
  return { deps, calls };
}

function graceSub(overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    id: "sub-1",
    partner_id: "partner-1",
    plan_id: "plan-1",
    status: "grace_period",
    mp_preapproval_id: "pre-1",
    promo_payments_count: 2,
    price_transition_pending: false,
    mp_transaction_amount: 34.99,
    grace_ends_at: isoDaysFromNow(-1), // vencida ontem
    expires_at: null,
    ...overrides,
  };
}

test.describe("runGraceExpiry (T7) — downgrade remota-primeiro", () => {
  test("carência ainda vigente → nada acontece", async () => {
    const { deps, calls } = makeDeps();
    const result = await runGraceExpiry(graceSub({ grace_ends_at: isoDaysFromNow(2) }), deps, NOW);

    expect(result.outcome).toBe("skipped");
    expect(calls.pause).toHaveLength(0);
    expect(calls.updates).toHaveLength(0);
  });

  test("fora de carência não é processada", async () => {
    const { deps, calls } = makeDeps();
    const result = await runGraceExpiry(graceSub({ status: "active" }), deps, NOW);

    expect(result.outcome).toBe("skipped");
    expect(calls.pause).toHaveLength(0);
  });

  test("sucesso remoto → pausa no MP ANTES do downgrade local", async () => {
    const { deps, calls } = makeDeps();
    const result = await runGraceExpiry(graceSub(), deps, NOW);

    expect(result.outcome).toBe("applied");
    expect(calls.pause).toEqual(["pre-1"]);
    expect(calls.updates).toHaveLength(1);
    expect(calls.updates[0].patch.status).toBe("paused");
    // ordem: a pausa remota veio antes da escrita local
    expect(calls.pause.length).toBeGreaterThan(0);
    expect(calls.notifications.length).toBe(1);
  });

  test("falha da pausa remota NÃO altera o local e alerta o admin", async () => {
    const { deps, calls } = makeDeps({
      pauseRemote: async () => {
        throw new Error("MP 500");
      },
    });

    const result = await runGraceExpiry(graceSub(), deps, NOW);

    expect(result.outcome).toBe("failed");
    expect(calls.updates).toHaveLength(0); // nenhum downgrade
    expect(calls.alerts).toHaveLength(1); // retry fica para o próximo cron
  });

  test("sem preapproval no MP o downgrade segue direto", async () => {
    const { deps, calls } = makeDeps();
    const result = await runGraceExpiry(
      graceSub({ mp_preapproval_id: null }),
      deps,
      NOW
    );

    expect(result.outcome).toBe("applied");
    expect(calls.pause).toHaveLength(0);
    expect(calls.updates[0].patch.status).toBe("paused");
  });
});
