import { NextRequest, NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { processMercadoPagoWebhook } from "@/lib/mercadopago-webhook-processor";

type AdminClient = NonNullable<ReturnType<typeof createAdminSupabase>>;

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
      if (topic === "payment" || topic === "subscription_authorized_payment") {
        await handlePaymentResource(admin, resource, String(dataId ?? ""));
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

  return NextResponse.json(result.body, { status: result.status });
}

/**
 * Pagamento avulso (PIX/cartão) ou parcela de assinatura.
 *
 * Qualquer falha de RPC PROPAGA exceção: o processador devolve 500 e o
 * evento não é marcado como processado. O crédito em si é idempotente
 * (mp_payment_id), então o reenvio não duplica.
 */
async function handlePaymentResource(
  admin: AdminClient,
  resource: unknown,
  resourceId: string
) {
  const payment = resource as any;
  const status = payment?.status ?? "unknown";
  const amount = Number(payment?.transaction_amount ?? payment?.amount ?? 0);
  const preapprovalId = payment?.preapproval_id ?? payment?.preapproval?.id ?? "";

  // ===== Parcela de assinatura =====
  if (preapprovalId) {
    const { error } = await admin.rpc("process_mp_payment_webhook", {
      p_payment_id: String(payment?.id ?? resourceId),
      p_preapproval_id: String(preapprovalId),
      p_status: status,
      p_amount: amount,
      p_payload: payment,
    });
    if (error) throw new Error(error.message);
    return;
  }

  if (status !== "approved" || amount <= 0) return;

  // ===== Pagamento avulso =====
  const meta = (payment?.metadata || {}) as Record<string, unknown>;
  const paymentMethodId = String(payment?.payment_method_id || "");
  const isPix = paymentMethodId === "pix";
  const itemMethod = isPix ? "pix" : "cartao";
  const soMethod = isPix
    ? "pix"
    : String(payment?.payment_type_id || "") === "debit_card"
      ? "debit_card"
      : "credit_card";
  const mpPaymentId = String(payment?.id ?? resourceId);

  if (meta.type === "order_item" && meta.order_item_id) {
    const { error } = await admin.rpc("credit_order_item_payment", {
      p_order_item_id: Number(meta.order_item_id),
      p_amount: amount,
      p_method: itemMethod,
      p_mp_payment_id: mpPaymentId,
      p_note: "Mercado Pago",
    });
    if (error) throw new Error(error.message);
    return;
  }

  if (meta.service_order_id || meta.type === "service_order") {
    const soId = String(meta.service_order_id || payment?.external_reference || "");
    if (!soId) return;

    const { error } = await admin.rpc("apply_so_payment", {
      p_service_order_id: soId,
      p_amount: amount,
      p_payment_method: soMethod,
      p_mp_payment_id: mpPaymentId,
    });
    if (error) throw new Error(error.message);

    // Notificação e taxa são best-effort: não podem impedir a baixa.
    await admin.rpc("notify_payment_received", { p_service_order_id: soId });
    await registerPlatformFee(admin, soId, payment, amount);
    return;
  }

  if (meta.type === "order" || meta.order_id) {
    const orderId = String(meta.order_id || payment?.external_reference || "");
    if (!orderId) return;

    const { error: orderErr } = await admin
      .from("orders")
      .update({ mp_payment_id: mpPaymentId, payment_method: itemMethod })
      .eq("id", orderId);
    if (orderErr) throw new Error(orderErr.message);

    const { data: prodItems } = await admin
      .from("order_items")
      .select("id, payment_status")
      .eq("order_id", orderId)
      .eq("item_type", "produto")
      .neq("payment_status", "pago");

    for (const it of prodItems || []) {
      const { error } = await admin.rpc("credit_order_item_payment", {
        p_order_item_id: it.id,
        p_amount: amount,
        p_method: itemMethod,
        p_mp_payment_id: mpPaymentId,
        p_note: "Mercado Pago",
      });
      if (error) throw new Error(error.message);
    }
    return;
  }

  console.warn("[MP/webhook] pagamento aprovado sem referência reconhecida:", {
    mpPaymentId,
    externalReference: payment?.external_reference ?? null,
  });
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
