import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { processMercadoPagoWebhook } from "@/lib/mercadopago-webhook-processor";
import {
  buildExternalEventKey,
  mapPaymentStatus,
  resolveReversalAmount,
  sanitizePaymentPayload,
} from "@/lib/payment-event-mapper";
import { OFFER } from "@/lib/billing-rules";
import {
  loadSubscription,
  makeLifecycleDeps,
  readFullPrice,
} from "@/lib/billing-deps";
import { runPriceTransition, applyChargebackOnSubscription } from "@/lib/subscription-lifecycle";
import { applyReversalEffect } from "@/lib/payment-effects";
import { reportOperationalError } from "@/lib/system-event-store";
import {
  readLedgerBalance,
  readPaidBalance,
  type TargetType,
} from "@/lib/payment-targets";

type AdminClient = NonNullable<ReturnType<typeof createAdminSupabase>>;

interface WebhookContext {
  topic: string;
  action: string | null;
  notificationId: string | null;
}

/**
 * POST /api/mercadopago/webhook
 *
 * Tópicos suportados:
 *  - payment                          -> /v1/payments/{id}
 *  - preapproval                      -> /v1/preapprovals/{id}
 *  - subscription_preapproval         -> /v1/preapprovals/{id}
 *  - subscription_authorized_payment  -> /authorized_payments/{id}
 *
 * A assinatura é validada no formato documentado (manifest
 * id/request-id/ts) e erros de processamento devolvem 500 SEM marcar o
 * evento como processado, para o Mercado Pago reenviar.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-signature");
  const requestId = req.headers.get("x-request-id") ?? "";

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Payload inválido" }, { status: 400 });
  }

  const topic: string | null = body?.topic ?? body?.type ?? null;
  const dataId: string | null = body?.data?.id ?? body?.id ?? null;
  const action: string | null = body?.action ?? null;

  const admin = createAdminSupabase();
  if (!admin) {
    return NextResponse.json({ error: "Serviço indisponível" }, { status: 500 });
  }

  const mpAccessToken = process.env.MP_ACCESS_TOKEN;
  if (!mpAccessToken) {
    console.error("MP_ACCESS_TOKEN não configurado");
    return NextResponse.json({ error: "Configuração incompleta" }, { status: 500 });
  }

  // Log bruto para auditoria (best effort: não pode impedir o crédito).
  try {
    await admin.from("mercadopago_webhook_logs").insert({
      event_type: topic ?? "unknown",
      resource_id: String(dataId ?? ""),
      resource_type: topic ?? "unknown",
      payload: body,
      processed: false,
    });
  } catch (e) {
    console.warn("[MP/webhook] falha ao gravar log bruto:", e);
  }

  const result = await processMercadoPagoWebhook({
    secret: process.env.MP_WEBHOOK_SECRET,
    signatureHeader: signature,
    requestId,
    topic,
    dataId,
    action,
    body,

    fetchResource: async (path) => {
      const r = await fetch(`https://api.mercadopago.com${path}`, {
        headers: { Authorization: `Bearer ${mpAccessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) {
        throw new Error(`Mercado Pago respondeu ${r.status}`);
      }
      return r.json();
    },

    processEvent: async (resource) => {
      const context: WebhookContext = {
        topic: topic ?? "",
        action,
        // body.id é o id da NOTIFICAÇÃO quando data.id traz o id do recurso
        notificationId: body?.data?.id && body?.id != null ? String(body.id) : null,
      };

      if (topic === "payment" || topic === "subscription_authorized_payment") {
        await handlePaymentResource(admin, resource, String(dataId ?? ""), context);
        return;
      }

      if (topic === "chargeback") {
        await handleChargebackResource(admin, resource, String(dataId ?? ""), context);
        return;
      }

      // preapproval / subscription_preapproval
      const preapproval = resource as { status?: string };
      const { error } = await admin.rpc("process_mp_preapproval_webhook", {
        p_preapproval_id: String(dataId ?? ""),
        p_status: preapproval?.status ?? "unknown",
        p_payload: body,
      });
      if (error) throw new Error(error.message);
    },

    markProcessed: async () => {
      const { error } = await admin
        .from("mercadopago_webhook_logs")
        .update({ processed: true })
        .eq("resource_id", String(dataId ?? ""))
        .eq("resource_type", topic ?? "");
      if (error) throw new Error(error.message);
    },

    logError: (message) => console.error(message),
  });

  if (result.status >= 500) {
    await reportOperationalError({
      source: "webhook",
      route: "/api/mercadopago/webhook",
      error: new Error("Falha ao processar webhook do Mercado Pago"),
      context: { topic: topic ?? "unknown", status: result.status },
    });
  }

  return NextResponse.json(result.body, { status: result.status });
}

/**
 * Pagamento avulso (PIX/cartão) ou parcela de assinatura.
 *
 * T4: o crédito/débito passa pelo ledger (record_payment_event), que é
 * idempotente e deriva o saldo — NÃO chamamos mais as RPCs antigas de
 * crédito no mesmo request (elas ficam para compatibilidade/rollback).
 * Qualquer falha de RPC propaga exceção: o processador devolve 500 e o
 * evento não é marcado como processado, então o MP reenvia.
 */
async function handlePaymentResource(
  admin: AdminClient,
  resource: unknown,
  resourceId: string,
  context: WebhookContext
) {
  const payment = resource as any;
  const status = String(payment?.status ?? "unknown");
  const refundedAmount = readRefundedAmount(payment);
  const eventType = mapPaymentStatus(status, { refundedAmount });
  if (!eventType) return; // status que não altera saldo

  const transactionAmount = Number(payment?.transaction_amount ?? payment?.amount ?? 0);
  const preapprovalId = String(payment?.preapproval_id ?? payment?.preapproval?.id ?? "");
  const mpPaymentId = String(payment?.id ?? resourceId);

  const externalEventKey = buildExternalEventKey({
    notificationId: context.notificationId,
    resourceId,
    topic: context.topic,
    action: context.action,
    status,
    amount: transactionAmount,
    dateLastUpdated: payment?.date_last_updated ?? null,
  });

  const payload = sanitizePaymentPayload(payment);
  const refundId = readRefundId(payment);

  const record = async (
    targetType: TargetType,
    targetId: string,
    amount: number,
    needsReview = false
  ) => {
    const { error } = await admin.rpc("record_payment_event", {
      p_provider: "mercadopago",
      p_mp_payment_id: mpPaymentId,
      p_event_type: eventType,
      p_target_type: targetType,
      p_target_id: targetId,
      p_amount: amount,
      p_external_event_key: externalEventKey,
      p_refund_id: refundId,
      p_payload: needsReview ? { ...payload, needs_review: true } : payload,
    });
    if (error) throw new Error(error.message);
  };

  // ===== Parcela de assinatura =====
  if (preapprovalId) {
    const { data: sub, error } = await admin
      .from("partner_subscriptions")
      .select("id")
      .eq("mp_preapproval_id", preapprovalId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!sub) {
      console.warn("[MP/webhook] parcela sem assinatura local:", preapprovalId);
      return;
    }

    if (eventType === "approved" || eventType === "rejected") {
      await record("partner_subscription", sub.id, transactionAmount);
    } else {
      // Reversão: valor informado pelo MP, ou — sem amount — o saldo
      // restante do ledger com flag de revisão (spec 4.6).
      const ledger = await readLedgerBalance(admin, "partner_subscription", sub.id);
      const reported = eventType === "refunded" ? refundedAmount : transactionAmount;
      const { amount, needsReview } = resolveReversalAmount(
        reported > 0 ? reported : null,
        ledger.balance
      );
      await record("partner_subscription", sub.id, amount, needsReview);
    }

    // T6: a 4ª aprovação dispara o PUT de preço NA HORA; falha deixa
    // price_transition_pending e o cron (T11) repete.
    if (eventType === "approved") {
      await maybeTransitionPrice(admin, sub.id);
    }

    // T9: chargeback de parcela → Básico + pausa no MP (remota-primeiro).
    if (eventType === "chargeback") {
      const snapshot = await loadSubscription(admin, sub.id);
      if (snapshot) {
        const outcome = await applyChargebackOnSubscription(
          snapshot,
          makeLifecycleDeps(admin)
        );
        if (outcome.outcome === "failed") {
          console.error(
            "[MP/webhook] chargeback de assinatura sem pausa remota (revisar):",
            outcome.reason
          );
        }
      }
    }
    return;
  }

  // ===== Pagamento avulso =====
  const meta = (payment?.metadata || {}) as Record<string, unknown>;
  let targetType: TargetType | null = null;
  let targetId = "";

  if (meta.type === "order_item" && meta.order_item_id) {
    targetType = "order_item";
    targetId = String(meta.order_item_id);
  } else if (meta.service_order_id || meta.type === "service_order") {
    targetType = "service_order";
    targetId = String(meta.service_order_id || payment?.external_reference || "");
  } else if (meta.type === "order" || meta.order_id) {
    targetType = "order";
    targetId = String(meta.order_id || payment?.external_reference || "");
  }

  // Reembolso/chargeback costuma vir sem metadata: recupera o alvo pela
  // intenção criada no checkout.
  if (!targetType || !targetId) {
    const { data: intent } = await admin
      .from("payment_intents")
      .select("target_type, target_id")
      .eq("mp_payment_id", mpPaymentId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (intent) {
      targetType = intent.target_type as TargetType;
      targetId = intent.target_id;
    }
  }

  if (!targetType || !targetId) {
    console.warn("[MP/webhook] evento sem alvo reconhecido:", { mpPaymentId, status });
    return;
  }

  if (eventType === "approved" || eventType === "rejected") {
    await record(targetType, targetId, transactionAmount);
  } else {
    const paidBalance = await readPaidBalance(admin, targetType, targetId);
    const reported = eventType === "refunded" ? refundedAmount : transactionAmount;
    const { amount, needsReview } = resolveReversalAmount(
      reported > 0 ? reported : null,
      paidBalance
    );
    await record(targetType, targetId, amount, needsReview);
  }

  // Pedido: baixa também os itens de produto (antes feito por
  // credit_order_item_payment). Agora cada item vira evento próprio,
  // limitado ao restante do item — nada de creditar o total em cada um.
  if (targetType === "order" && eventType === "approved") {
    const { data: items, error } = await admin
      .from("order_items")
      .select("id, price, quantity, amount_paid")
      .eq("order_id", targetId)
      .eq("item_type", "produto")
      .neq("payment_status", "pago");
    if (error) throw new Error(error.message);

    for (const item of items || []) {
      const remaining = Math.max(
        Number(item.price || 0) * Number(item.quantity || 1) - Number(item.amount_paid || 0),
        0
      );
      if (remaining <= 0) continue;
      const { error: itemError } = await admin.rpc("record_payment_event", {
        p_provider: "mercadopago",
        p_mp_payment_id: mpPaymentId,
        p_event_type: "approved",
        p_target_type: "order_item",
        p_target_id: String(item.id),
        p_amount: remaining,
        p_external_event_key: `${externalEventKey}:item:${item.id}`,
        p_refund_id: null,
        p_payload: payload,
      });
      if (itemError) throw new Error(itemError.message);
    }
  }

  // T8/T9: efeito operacional (cancelamento + estoque) apenas se o
  // pedido/OS não iniciou — idempotente, o ledger já tratou o financeiro.
  if (eventType === "refunded" || eventType === "chargeback") {
    const effect = await applyReversalEffect(
      admin,
      targetType as "order" | "order_item" | "service_order",
      targetId,
      eventType
    );
    if (effect.warning) {
      // Não mascarra o lançamento: avisa para correção manual de estoque.
      console.error("[MP/webhook] efeito operacional pendente:", effect.warning);
    }
  }

  // Notificação e taxa continuam best-effort (não são crédito).
  if (targetType === "service_order" && eventType === "approved") {
    await admin.rpc("notify_payment_received", { p_service_order_id: targetId });
    await registerPlatformFee(admin, targetId, payment, transactionAmount);
  }
}

/**
 * Tópico de disputa/chargeback: o recurso nem sempre traz metadata, então o
 * alvo vem da intenção registrada no checkout. Sem amount, reverte o saldo
 * restante e sinaliza revisão manual.
 */
async function handleChargebackResource(
  admin: AdminClient,
  resource: unknown,
  resourceId: string,
  context: WebhookContext
) {
  const chargeback = resource as any;
  const mpPaymentId = String(chargeback?.payment_id ?? chargeback?.payment?.id ?? "");
  if (!mpPaymentId) {
    console.warn("[MP/webhook] chargeback sem payment_id:", resourceId);
    return;
  }

  const { data: intent } = await admin
    .from("payment_intents")
    .select("target_type, target_id")
    .eq("mp_payment_id", mpPaymentId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!intent) {
    console.warn("[MP/webhook] chargeback sem alvo local:", mpPaymentId);
    return;
  }

  const targetType = intent.target_type as TargetType;
  const targetId = intent.target_id as string;
  const paidBalance = await readPaidBalance(admin, targetType, targetId);
  const reported = Number(chargeback?.amount ?? chargeback?.transaction_amount ?? 0);
  const { amount, needsReview } = resolveReversalAmount(
    reported > 0 ? reported : null,
    paidBalance
  );

  const { error } = await admin.rpc("record_payment_event", {
    p_provider: "mercadopago",
    p_mp_payment_id: mpPaymentId,
    p_event_type: "chargeback",
    p_target_type: targetType,
    p_target_id: targetId,
    p_amount: amount,
    p_external_event_key: buildExternalEventKey({
      notificationId: context.notificationId,
      resourceId,
      topic: context.topic,
      action: context.action,
      status: "charged_back",
      amount: reported,
      dateLastUpdated: chargeback?.date_last_updated ?? chargeback?.date_created ?? null,
    }),
    p_refund_id: null,
    p_payload: {
      ...sanitizePaymentPayload(chargeback),
      needs_review: needsReview,
      chargeback_id: resourceId,
    },
  });
  if (error) throw new Error(error.message);

  // T9: efeito por alvo. Assinatura → Básico + pausa remota (remota-
  // primeiro); pedido/OS → cancela só se não iniciou, com estoque.
  if (targetType === "partner_subscription") {
    const snapshot = await loadSubscription(admin, targetId);
    if (snapshot) {
      const outcome = await applyChargebackOnSubscription(
        snapshot,
        makeLifecycleDeps(admin)
      );
      if (outcome.outcome === "failed") {
        console.error(
          "[MP/webhook] chargeback de assinatura sem pausa remota (revisar):",
          outcome.reason
        );
      }
    }
    return;
  }

  const effect = await applyReversalEffect(
    admin,
    targetType as "order" | "order_item" | "service_order",
    targetId,
    "chargeback"
  );
  if (effect.warning) {
    console.error("[MP/webhook] efeito operacional pendente:", effect.warning);
  }
}

/** Total reembolsado informado pelo MP (campo direto ou soma dos refunds). */
function readRefundedAmount(payment: any): number {
  const direct = Number(payment?.transaction_amount_refunded ?? 0);
  if (direct > 0) return direct;
  if (Array.isArray(payment?.refunds)) {
    return payment.refunds.reduce((s: number, r: any) => s + Number(r?.amount || 0), 0);
  }
  return 0;
}

function readRefundId(payment: any): string | null {
  if (Array.isArray(payment?.refunds) && payment.refunds[0]?.id != null) {
    return String(payment.refunds[0].id);
  }
  return null;
}

/**
 * T6: tenta o PUT de preço logo após a aprovação que completou a 4ª
 * parcela. Best-effort de propósito: falha deixa `price_transition_pending`
 * e o cron diário (T11) repete — o valor local não muda sem confirmação.
 */
async function maybeTransitionPrice(admin: AdminClient, subId: string): Promise<void> {
  try {
    const snapshot = await loadSubscription(admin, subId);
    if (!snapshot) return;
    const fullPrice = await readFullPrice(admin, snapshot.plan_id, OFFER.fullPrice);
    const outcome = await runPriceTransition(
      snapshot,
      fullPrice,
      makeLifecycleDeps(admin)
    );
    if (outcome.outcome !== "skipped") {
      console.info("[MP/webhook] transição de preço:", JSON.stringify(outcome));
    }
  } catch (err) {
    console.warn("[MP/webhook] transição de preço não concluída (cron repete):", err);
  }
}

/**
 * Registra a taxa da plataforma em serviço próprio do parceiro
 * (commission_percentage = 0), cuja comissão vinha só do application_fee.
 * Best-effort e idempotente (só escreve se commission_value = 0).
 */
async function registerPlatformFee(
  admin: AdminClient,
  soId: string,
  payment: any,
  amount: number
) {
  try {
    const feeFromField = Number(payment?.application_fee_amount || 0);
    const feeFromDetails = Array.isArray(payment?.fee_details)
      ? (payment.fee_details as { type?: string; amount?: number }[])
          .filter((f) => String(f.type || "").toLowerCase().includes("application"))
          .reduce((s, f) => s + Number(f.amount || 0), 0)
      : 0;
    const feeAmount = feeFromField || feeFromDetails;
    if (feeAmount <= 0) return;

    const { data: soRow } = await admin
      .from("service_orders")
      .select("total, commission_percentage, commission_value")
      .eq("id", soId)
      .maybeSingle();

    const soTotal = Number(soRow?.total || 0);
    if (
      !soRow ||
      soTotal <= 0 ||
      Number(soRow.commission_percentage || 0) > 0 ||
      Number(soRow.commission_value || 0) > 0
    ) {
      return;
    }

    const feePct = Math.round((feeAmount / amount) * 10000) / 100;
    const commissionValue = Math.round(soTotal * (feePct / 100) * 100) / 100;
    if (commissionValue <= 0) return;

    await admin
      .from("service_orders")
      .update({
        commission_value: commissionValue,
        partner_value: Math.round((soTotal - commissionValue) * 100) / 100,
      })
      .eq("id", soId);
  } catch (e) {
    console.warn("[MP/webhook] falha ao registrar taxa da plataforma:", e);
  }
}
