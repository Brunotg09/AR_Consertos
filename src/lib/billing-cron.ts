import {
  runCourtesyExpiry,
  runGraceExpiry,
  runPriceTransition,
  type LifecycleDeps,
  type SubscriptionSnapshot,
} from "@/lib/subscription-lifecycle";

/**
 * Cron diário único (T11, spec 5): processa, EM ORDEM,
 *   1. transições promocionais pendentes;
 *   2. carências vencidas;
 *   3. cortesias expiradas.
 *
 * Cada item é idempotente e independente: falha em um não impede os
 * demais (try/catch por item). O relatório sai sem PII — só id/outcome.
 */

export type CronStep = "price_transitions" | "grace_expiry" | "courtesy_expiry";

export const CRON_STEPS: CronStep[] = [
  "price_transitions",
  "grace_expiry",
  "courtesy_expiry",
];

export interface CronStepResult {
  id: string;
  outcome: string;
  reason?: string;
}

export type CronReport = Record<CronStep, CronStepResult[]>;

export interface BillingCronDeps {
  /** Dependências de transição (MP + banco), mesmas do webhook. */
  lifecycle: LifecycleDeps;
  /** 1. assinaturas com transição de preço pendente. */
  listPriceTransitions: () => Promise<SubscriptionSnapshot[]>;
  /** 2. assinaturas em carência cujo prazo já passou. */
  listGraceExpired: () => Promise<SubscriptionSnapshot[]>;
  /** 3. cortesias com expires_at vencido. */
  listCourtesyExpired: () => Promise<SubscriptionSnapshot[]>;
  /** Preço cheio do plano da assinatura. */
  fullPriceFor: (sub: SubscriptionSnapshot) => Promise<number>;
}

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runBillingDaily(
  cron: BillingCronDeps,
  now: Date = new Date()
): Promise<CronReport> {
  const report: CronReport = {
    price_transitions: [],
    grace_expiry: [],
    courtesy_expiry: [],
  };

  // 1. Transições promocionais pendentes
  let priceSubs: SubscriptionSnapshot[] = [];
  try {
    priceSubs = await cron.listPriceTransitions();
  } catch (err) {
    report.price_transitions.push({ id: "-", outcome: "failed", reason: reasonOf(err) });
  }
  for (const sub of priceSubs) {
    try {
      const fullPrice = await cron.fullPriceFor(sub);
      const result = await runPriceTransition(sub, fullPrice, cron.lifecycle, now);
      report.price_transitions.push({ id: sub.id, ...result });
    } catch (err) {
      report.price_transitions.push({ id: sub.id, outcome: "failed", reason: reasonOf(err) });
    }
  }

  // 2. Carências vencidas (remota-primeiro: pausa no MP, depois downgrade)
  let graceSubs: SubscriptionSnapshot[] = [];
  try {
    graceSubs = await cron.listGraceExpired();
  } catch (err) {
    report.grace_expiry.push({ id: "-", outcome: "failed", reason: reasonOf(err) });
  }
  for (const sub of graceSubs) {
    try {
      const result = await runGraceExpiry(sub, cron.lifecycle, now);
      report.grace_expiry.push({ id: sub.id, ...result });
    } catch (err) {
      report.grace_expiry.push({ id: sub.id, outcome: "failed", reason: reasonOf(err) });
    }
  }

  // 3. Cortesias expiradas (sem expires_at nunca entra aqui)
  let courtesySubs: SubscriptionSnapshot[] = [];
  try {
    courtesySubs = await cron.listCourtesyExpired();
  } catch (err) {
    report.courtesy_expiry.push({ id: "-", outcome: "failed", reason: reasonOf(err) });
  }
  for (const sub of courtesySubs) {
    try {
      const result = await runCourtesyExpiry(sub, cron.lifecycle, now);
      report.courtesy_expiry.push({ id: sub.id, ...result });
    } catch (err) {
      report.courtesy_expiry.push({ id: sub.id, outcome: "failed", reason: reasonOf(err) });
    }
  }

  return report;
}

/**
 * Autenticação do cron: exige CRON_SECRET e o header `Bearer <secret>`.
 * Sem secret configurado, NADA é autorizado (nunca roda em aberto).
 */
export function isCronAuthorized(
  authorizationHeader: string | null,
  secret: string | undefined
): boolean {
  if (!secret) return false;
  if (!authorizationHeader) return false;
  return authorizationHeader === `Bearer ${secret}`;
}
