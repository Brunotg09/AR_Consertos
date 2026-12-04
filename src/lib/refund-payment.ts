import { assertRefundAmount } from "@/lib/billing-rules";
import type { TargetType } from "@/lib/payment-targets";

/**
 * Reembolso administrativo (T8) — validação pura + orquestração com
 * dependências injetadas.
 *
 * Fluxo remote-first (spec 4.5):
 *   1. valida alvo/valor/motivo/uuid;
 *   2. MP primeiro (`POST /v1/payments/{id}/refunds` com chave de
 *      idempotência) — falha ⇒ NENHUMA escrita local;
 *   3. grava o evento no ledger com `refund_id` + ator + motivo;
 *   4. efeito operacional apenas se o pedido/OS não iniciou.
 */

export const REFUND_TARGETS = [
  "order_item",
  "order",
  "service_order",
  "partner_subscription",
] as const;

export type RefundTarget = (typeof REFUND_TARGETS)[number];

export interface RefundRequest {
  targetType: RefundTarget;
  targetId: string;
  amount: number;
  reason: string;
  /** uuid gerado no cliente: torna o duplo clique idempotente. */
  clientRefundId: string;
  /** quem pediu (admin) — vai para auditoria do ledger. */
  actor?: string | null;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRefundTarget(value: string): value is RefundTarget {
  return (REFUND_TARGETS as readonly string[]).includes(value);
}

export function refundIdempotencyKey(req: {
  targetType: string;
  targetId: string;
  clientRefundId: string;
}): string {
  return `refund:${req.targetType}:${req.targetId}:${req.clientRefundId}`;
}

/** Validação pura (sem saldo — `assertRefundAmount` cobre o limite). */
export function validateRefundRequest(
  input: Partial<RefundRequest> | null | undefined
): { ok: true; value: Omit<RefundRequest, "amount"> & { amount: number } } | { ok: false; error: string } {
  const targetType = String(input?.targetType ?? "");
  if (!isRefundTarget(targetType)) {
    return { ok: false, error: "Alvo de reembolso inválido" };
  }

  const targetId = String(input?.targetId ?? "").trim();
  if (!targetId) {
    return { ok: false, error: "Identificador do alvo é obrigatório" };
  }

  const reason = String(input?.reason ?? "").trim();
  if (reason.length < 5) {
    return { ok: false, error: "Informe o motivo do reembolso (mínimo 5 caracteres)" };
  }

  const clientRefundId = String(input?.clientRefundId ?? "").trim();
  if (!UUID_RE.test(clientRefundId)) {
    return { ok: false, error: "Identificador de idempotência inválido (uuid)" };
  }

  const amount = Number(input?.amount);
  if (!Number.isFinite(amount)) {
    return { ok: false, error: "Valor de reembolso inválido" };
  }

  return {
    ok: true,
    value: {
      targetType: targetType as RefundTarget,
      targetId,
      amount,
      reason,
      clientRefundId,
      actor: input?.actor ?? null,
    },
  };
}

export interface RefundOutcome {
  status: 200 | 400 | 409 | 502;
  body: Record<string, unknown>;
}

export interface RefundDeps {
  /** Saldo pago atual do alvo. */
  getBalance: (targetType: RefundTarget, targetId: string) => Promise<number>;
  /** Id do pagamento no MP para o alvo (null → não há o que reembolsar). */
  getMpPaymentId: (targetType: RefundTarget, targetId: string) => Promise<string | null>;
  /** POST /v1/payments/{id}/refunds (lança exceção em falha). */
  createRefund: (
    paymentId: string,
    amount: number,
    idempotencyKey: string
  ) => Promise<{ id: string | null }>;
  /** Grava o evento no ledger (idempotente por chave/refund). */
  recordEvent: (input: {
    mpPaymentId: string;
    refundId: string | null;
    amount: number;
    targetType: RefundTarget;
    targetId: string;
    externalEventKey: string;
    reason: string;
    actor: string | null;
    clientRefundId: string;
  }) => Promise<void>;
  /** Cancelamento/estoque quando o pedido/OS não iniciou. */
  applyEffect: (
    targetType: RefundTarget,
    targetId: string,
    reason: string
  ) => Promise<{ cancelled: boolean; stockRestoredItems: number; warning?: string }>;
}

export async function executeRefund(
  input: Partial<RefundRequest> | null | undefined,
  deps: RefundDeps
): Promise<RefundOutcome> {
  const validated = validateRefundRequest(input);
  if (!validated.ok) {
    return { status: 400, body: { error: validated.error } };
  }
  const request = validated.value;

  // 1. Saldo: valor > saldo ou <= 0 é rejeitado ANTES do MP.
  let balance: number;
  try {
    balance = await deps.getBalance(request.targetType, request.targetId);
  } catch (err) {
    return { status: 409, body: { error: `Alvo inacessível: ${errMessage(err)}` } };
  }

  try {
    assertRefundAmount(request.amount, balance);
  } catch (err) {
    return { status: 400, body: { error: errMessage(err), balance } };
  }

  const mpPaymentId = await deps.getMpPaymentId(request.targetType, request.targetId);
  if (!mpPaymentId) {
    return {
      status: 409,
      body: { error: "Não há pagamento no Mercado Pago registrado para este alvo" },
    };
  }

  const idempotencyKey = refundIdempotencyKey(request);

  // 2. MP PRIMEIRO: falha ⇒ nada muda localmente (spec 4.5.3).
  let mpRefundId: string | null = null;
  try {
    const result = await deps.createRefund(mpPaymentId, request.amount, idempotencyKey);
    mpRefundId = result.id;
  } catch (err) {
    return {
      status: 502,
      body: {
        error: "O Mercado Pago recusou o reembolso. Nada foi alterado localmente.",
        detail: errMessage(err),
      },
    };
  }

  // 3. Ledger (idempotente por refund_id / chave externa).
  await deps.recordEvent({
    mpPaymentId,
    refundId: mpRefundId,
    amount: request.amount,
    targetType: request.targetType,
    targetId: request.targetId,
    externalEventKey: idempotencyKey,
    reason: request.reason,
    actor: request.actor ?? null,
    clientRefundId: request.clientRefundId,
  });

  // 4. Efeito operacional (cancela/estoque) — só se não iniciou.
  //    Parcela de assinatura NÃO muda o plano (spec 4.5.7).
  let effect: { cancelled: boolean; stockRestoredItems: number; warning?: string } = {
    cancelled: false,
    stockRestoredItems: 0,
  };
  if (request.targetType !== "partner_subscription") {
    effect = await deps.applyEffect(
      request.targetType,
      request.targetId,
      `reembolso: ${request.reason}`
    );
  }

  return {
    status: 200,
    body: {
      success: true,
      refund_id: mpRefundId,
      amount: request.amount,
      balance_after: Math.max(balance - request.amount, 0),
      effect,
    },
  };
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
