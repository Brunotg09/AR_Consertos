import {
  OFFER,
  SubStatus,
  courtesyExpired,
  graceExpired,
  priceTransitionDue,
} from "@/lib/billing-rules";

/**
 * Ciclo de vida da assinatura (T6–T10) — transições com escrita local
 * apenas APÓS sucesso remoto (remote-first), sempre idempotentes.
 *
 * Todas as funções recebem os efeitos como dependências: os testes usam
 * fakes e nenhuma delas toca em rede ou banco diretamente.
 */

export interface SubscriptionSnapshot {
  id: string;
  partner_id?: string;
  plan_id?: string | null;
  status: SubStatus;
  mp_preapproval_id: string | null;
  promo_payments_count: number;
  price_transition_pending: boolean;
  mp_transaction_amount: number | null;
  grace_ends_at: string | null;
  expires_at?: string | null;
}

export interface LifecycleDeps {
  /** PUT /preapproval/{id} → novo preço (lança exceção em falha). */
  updatePrice: (preapprovalId: string, amount: number, idempotencyKey: string) => Promise<void>;
  /** PUT /preapproval/{id} → status "paused" (lança exceção em falha). */
  pauseRemote: (preapprovalId: string, idempotencyKey: string) => Promise<void>;
  /** Escrita local (partner_subscriptions). */
  updateSubscription: (id: string, patch: Record<string, unknown>) => Promise<void>;
  /** Alerta para o admin (falha remota pendente, T7/T9). */
  alertAdmin?: (message: string, context?: Record<string, unknown>) => Promise<void>;
  /** Notificação ao parceiro. */
  notifyPartner?: (
    partnerId: string,
    type: string,
    title: string,
    message: string,
    data?: Record<string, unknown>
  ) => Promise<void>;
}

export type LifecycleOutcome =
  | { outcome: "skipped"; reason: string }
  | { outcome: "applied"; detail?: string }
  | { outcome: "pending"; reason: string }   // mantém pendente para o cron
  | { outcome: "failed"; reason: string };   // falha remota: nada local mudou

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isNotFound(err: unknown): boolean {
  return /not.?found|404/i.test(messageOf(err));
}

/**
 * Pausa remota tolerando 404: preapproval inexistente no MP não tem mais
 * como cobrar, então o downgrade local pode seguir. Devolve null quando
 * não há pendência remota, ou a mensagem de falha real.
 */
async function pauseAtMp(
  sub: SubscriptionSnapshot,
  deps: LifecycleDeps,
  key: string
): Promise<string | null> {
  if (!sub.mp_preapproval_id) return null;
  try {
    await deps.pauseRemote(sub.mp_preapproval_id, key);
    return null;
  } catch (err) {
    if (isNotFound(err)) return null;
    return messageOf(err);
  }
}

/**
 * Reativação automática (espelho da regra do ledger/T3): só dentro da
 * carência ou para assinatura pendente. Depois do prazo/downgrade, não.
 */
export function canReactivate(
  status: SubStatus,
  graceEndsAt: Date | string | null | undefined,
  now: Date
): boolean {
  if (status === "pending") return true;
  if (status === "active") return true;
  if (status !== "grace_period") return false;
  if (!graceEndsAt) return true;
  const end = graceEndsAt instanceof Date ? graceEndsAt : new Date(graceEndsAt);
  if (Number.isNaN(end.getTime())) return true;
  return now.getTime() <= end.getTime();
}

/**
 * T6 — transição promocional após a 4ª aprovação (spec 4.1.7–4.1.8).
 *
 * - tenta o PUT para o preço cheio imediatamente;
 * - sucesso → limpa `price_transition_pending` e grava `mp_transaction_amount`;
 * - falha → apenas marca `price_transition_pending` (nenhum valor muda) e o
 *   cron repete;
 * - repetir com o preço já aplicado não chama o MP de novo (idempotente).
 */
export async function runPriceTransition(
  sub: SubscriptionSnapshot,
  fullPrice: number,
  deps: LifecycleDeps,
  now: Date = new Date()
): Promise<LifecycleOutcome> {
  if (!sub.mp_preapproval_id) {
    return { outcome: "skipped", reason: "sem preapproval no MP" };
  }

  const due = sub.price_transition_pending || priceTransitionDue(sub.promo_payments_count);
  if (!due) {
    return { outcome: "skipped", reason: "transição não pendente" };
  }

  const alreadyApplied =
    !sub.price_transition_pending && sub.mp_transaction_amount === fullPrice;
  if (alreadyApplied) {
    return { outcome: "skipped", reason: "preço cheio já aplicado" };
  }

  try {
    await deps.updatePrice(
      sub.mp_preapproval_id,
      fullPrice,
      `price:${sub.id}:${sub.promo_payments_count}`
    );
  } catch (err) {
    // Falha remota: só a FLAG muda (valor local continua o confirmado).
    if (!sub.price_transition_pending) {
      await deps
        .updateSubscription(sub.id, {
          price_transition_pending: true,
          updated_at: now.toISOString(),
        })
        .catch(() => undefined);
    }
    return { outcome: "pending", reason: messageOf(err) };
  }

  await deps.updateSubscription(sub.id, {
    price_transition_pending: false,
    mp_transaction_amount: fullPrice,
    updated_at: now.toISOString(),
  });
  await deps.notifyPartner?.(
    sub.partner_id ?? "",
    "promo_ending",
    "Promoção encerrada",
    `Sua promoção acabou. O valor mensal agora é R$ ${fullPrice.toFixed(2)}.`,
    { subscription_id: sub.id, new_amount: fullPrice }
  );
  return { outcome: "applied" };
}

/**
 * T7 — carência vencida (spec 4.4.4–4.4.5): pausa o preapproval NO MP
 * primeiro; sucesso → downgrade local para `paused` (benefício Básico).
 * Falha → estado local intocado + alerta para o admin (retry no próximo cron).
 */
export async function runGraceExpiry(
  sub: SubscriptionSnapshot,
  deps: LifecycleDeps,
  now: Date = new Date()
): Promise<LifecycleOutcome> {
  if (sub.status !== "grace_period") {
    return { outcome: "skipped", reason: "sem carência ativa" };
  }
  if (!graceExpired(sub.grace_ends_at ? new Date(sub.grace_ends_at) : null, now)) {
    return { outcome: "skipped", reason: "carência ainda vigente" };
  }

  const pauseError = await pauseAtMp(sub, deps, `grace:${sub.id}`);
  if (pauseError) {
    await deps
      .alertAdmin?.("Falha ao pausar preapproval após vencimento da carência", {
        subscription_id: sub.id,
        error: pauseError,
      })
      .catch(() => undefined);
    return { outcome: "failed", reason: pauseError };
  }

  await deps.updateSubscription(sub.id, {
    status: "paused",
    updated_at: now.toISOString(),
  });
  await deps.notifyPartner?.(
    sub.partner_id ?? "",
    "plan_downgraded",
    "Plano alterado",
    "A carência expirou sem regularização. Seu plano voltou para o Básico.",
    { subscription_id: sub.id }
  );
  return { outcome: "applied" };
}

/**
 * T10 — cortesia com expiração: sem `expires_at` nunca vence; com data,
 * no vencimento a assinatura encerra (`expired` → benefício Básico).
 * Se houver preapproval no MP, pausa remoto antes (remote-first).
 */
export async function runCourtesyExpiry(
  sub: SubscriptionSnapshot,
  deps: LifecycleDeps,
  now: Date = new Date()
): Promise<LifecycleOutcome> {
  if (sub.status !== "active" && sub.status !== "grace_period") {
    return { outcome: "skipped", reason: "assinatura não ativa" };
  }
  if (!sub.expires_at) {
    return { outcome: "skipped", reason: "sem data de expiração" };
  }
  if (!courtesyExpired(sub.expires_at, now)) {
    return { outcome: "skipped", reason: "ainda não venceu" };
  }

  const pauseError = await pauseAtMp(sub, deps, `courtesy:${sub.id}`);
  if (pauseError) {
    await deps
      .alertAdmin?.("Falha ao pausar preapproval da cortesia expirada", {
        subscription_id: sub.id,
        error: pauseError,
      })
      .catch(() => undefined);
    return { outcome: "failed", reason: pauseError };
  }

  await deps.updateSubscription(sub.id, {
    status: "expired",
    updated_at: now.toISOString(),
  });
  await deps.notifyPartner?.(
    sub.partner_id ?? "",
    "plan_downgraded",
    "Cortesia encerrada",
    "O período de cortesia terminou. Seu plano voltou para o Básico.",
    { subscription_id: sub.id }
  );
  return { outcome: "applied" };
}

/**
 * T9 — chargeback de parcela de assinatura: Básico + pausa no MP
 * imediatamente, remota-primeiro. Falha remota mantém o estado local e
 * alerta o admin (aguarda revisão manual); sucesso grava `paused`.
 */
export async function applyChargebackOnSubscription(
  sub: SubscriptionSnapshot,
  deps: LifecycleDeps,
  now: Date = new Date()
): Promise<LifecycleOutcome> {
  if (sub.status !== "active" && sub.status !== "grace_period" && sub.status !== "pending") {
    return { outcome: "skipped", reason: "assinatura já inativa" };
  }

  const pauseError = await pauseAtMp(sub, deps, `chargeback:${sub.id}`);
  if (pauseError) {
    await deps
      .alertAdmin?.("Chargeback de assinatura: pausa remota falhou, revisar manualmente", {
        subscription_id: sub.id,
        error: pauseError,
      })
      .catch(() => undefined);
    return { outcome: "failed", reason: pauseError };
  }

  await deps.updateSubscription(sub.id, {
    status: "paused",
    updated_at: now.toISOString(),
  });
  await deps.notifyPartner?.(
    sub.partner_id ?? "",
    "plan_downgraded",
    "Assinatura suspensa",
    "Detectamos um chargeback na sua assinatura. O plano foi suspenso e está sob revisão.",
    { subscription_id: sub.id }
  );
  return { outcome: "applied" };
}

/** Preço cheio da oferta vigente (T6 — 5ª cobrança). */
export const FULL_PRICE = OFFER.fullPrice;
