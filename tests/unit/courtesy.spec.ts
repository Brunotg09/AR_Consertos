import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { courtesyExpired } from "../../src/lib/billing-rules";
import {
  runCourtesyExpiry,
  type LifecycleDeps,
  type SubscriptionSnapshot,
} from "../../src/lib/subscription-lifecycle";

/**
 * T10 — cortesia com expiração (spec 8): vence só com `expires_at`;
 * a concessão manual NÃO consome a oferta de lançamento.
 */

const NOW = new Date("2026-12-01T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

test.describe("courtesyExpired (T10)", () => {
  test("vence na data informada", () => {
    const past = new Date(NOW.getTime() - 1000);
    expect(courtesyExpired(past, NOW)).toBe(true);
    expect(courtesyExpired(past.toISOString(), NOW)).toBe(true);
  });

  test("sem data NUNCA vence (vale até ação do admin)", () => {
    expect(courtesyExpired(null, NOW)).toBe(false);
    expect(courtesyExpired(undefined, NOW)).toBe(false);
    expect(courtesyExpired("", NOW)).toBe(false);
    expect(courtesyExpired("data-invalida", NOW)).toBe(false);
  });

  test("exatamente no prazo não vence; depois vence", () => {
    const expiry = new Date(NOW.getTime() + DAY_MS);
    expect(courtesyExpired(expiry, NOW)).toBe(false);
    expect(courtesyExpired(expiry, new Date(expiry.getTime()))).toBe(false);
    expect(courtesyExpired(expiry, new Date(expiry.getTime() + 1))).toBe(true);
  });
});

function sub(overrides: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot {
  return {
    id: "sub-1",
    partner_id: "partner-1",
    plan_id: "plan-1",
    status: "active",
    mp_preapproval_id: null,
    promo_payments_count: 0,
    price_transition_pending: false,
    mp_transaction_amount: null,
    grace_ends_at: null,
    expires_at: new Date(NOW.getTime() - DAY_MS).toISOString(), // vencida ontem
    ...overrides,
  };
}

interface Calls {
  pause: string[];
  updates: Record<string, unknown>[];
  alerts: unknown[];
}

function makeDeps(overrides: Partial<LifecycleDeps> = {}): {
  deps: LifecycleDeps;
  calls: Calls;
} {
  const calls: Calls = { pause: [], updates: [], alerts: [] };
  const deps: LifecycleDeps = {
    updatePrice: async () => undefined,
    pauseRemote: async (id) => {
      calls.pause.push(id);
    },
    updateSubscription: async (_id, patch) => {
      calls.updates.push(patch);
    },
    alertAdmin: async (...args) => {
      calls.alerts.push(args);
    },
    ...overrides,
  };
  return { deps, calls };
}

test.describe("runCourtesyExpiry (T10)", () => {
  test("cortesia sem data nunca expira", async () => {
    const { deps, calls } = makeDeps();
    const result = await runCourtesyExpiry(sub({ expires_at: null }), deps, NOW);

    expect(result.outcome).toBe("skipped");
    expect(calls.updates).toHaveLength(0);
  });

  test("antes do vencimento não faz nada", async () => {
    const { deps, calls } = makeDeps();
    const result = await runCourtesyExpiry(
      sub({ expires_at: new Date(NOW.getTime() + DAY_MS).toISOString() }),
      deps,
      NOW
    );

    expect(result.outcome).toBe("skipped");
    expect(calls.updates).toHaveLength(0);
  });

  test("no vencimento → encerra a assinatura (benefício Básico) e notifica", async () => {
    const { deps, calls } = makeDeps();
    const result = await runCourtesyExpiry(sub(), deps, NOW);

    expect(result.outcome).toBe("applied");
    expect(calls.updates).toHaveLength(1);
    expect(calls.updates[0].status).toBe("expired");
  });

  test("falha remota (quando há preapproval) mantém o estado e alerta", async () => {
    const { deps, calls } = makeDeps({
      pauseRemote: async () => {
        throw new Error("MP 500");
      },
    });

    const result = await runCourtesyExpiry(
      sub({ mp_preapproval_id: "pre-9" }),
      deps,
      NOW
    );

    expect(result.outcome).toBe("failed");
    expect(calls.updates).toHaveLength(0);
    expect(calls.alerts).toHaveLength(1);
  });
});

test.describe("concessão manual de cortesia não consome a oferta (T10)", () => {
  const PLAN_ROUTE = path.join(
    __dirname,
    "..",
    "..",
    "app",
    "api",
    "admin",
    "partners",
    "[id]",
    "plan",
    "route.ts"
  );
  const PLAN_RPC = path.join(
    __dirname,
    "..",
    "..",
    "supabase",
    "migrations",
    "20261201173000_preapproval_ativacao_carencia.sql"
  );

  test("a rota admin de plano não grava launch_offer_used_at", () => {
    const source = fs.readFileSync(PLAN_ROUTE, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(source).not.toMatch(/launch_offer_used_at/);
    expect(source).toContain("expires_at"); // expiração é aceita
  });

  test("a RPC admin_set_partner_plan não toca launch_offer_used_at", () => {
    const sql = fs.readFileSync(PLAN_RPC, "utf8");
    const block = sql.slice(sql.indexOf("admin_set_partner_plan"), sql.indexOf("process_mp_preapproval_webhook"));
    // a única gravação do campo no arquivo é no webhook de ATIVAÇÃO (4.1.5)
    expect(block).not.toMatch(/launch_offer_used_at\s*=/);
  });
});
