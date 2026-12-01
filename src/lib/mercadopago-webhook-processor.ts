import { verifyMercadoPagoSignature } from "@/lib/mercadopago-webhook-signature";
import { resolveMercadoPagoResource } from "@/lib/mercadopago-topics";

/**
 * Orquestração do webhook do Mercado Pago, com dependências injetadas.
 *
 * As três decisões de segurança ficam AQUI, testáveis sem rede nem banco:
 *
 *  1. Assinatura no formato documentado (manifest id/request-id/ts) —
 *     antes o código fazia HMAC do corpo cru e ainda quebrava em
 *     `timingSafeEqual` por comprimentos diferentes.
 *  2. Erro de processamento -> HTTP 500 e NÃO marca como processado,
 *     para o Mercado Pago reenviar. Antes o evento era marcado como
 *     processado mesmo com a RPC falhando: perda definitiva do crédito.
 *  3. Tópico não suportado -> 200 com `ignored`, para o MP parar de
 *     reenviar algo que nunca vamos tratar.
 */

export interface ProcessWebhookInput {
  secret: string | undefined;
  signatureHeader: string | null;
  requestId: string;
  topic: string | null;
  dataId: string | null;
  action?: string | null;
  body?: unknown;
  fetchResource: (path: string) => Promise<unknown>;
  processEvent: (resource: unknown) => Promise<void>;
  markProcessed: () => Promise<void>;
  logError: (message: string) => void;
}

export interface ProcessWebhookResult {
  status: number;
  body: Record<string, unknown>;
}

/** Extrai `data.id` (ou `id`) do corpo para conferir a assinatura. */
function extractDataId(input: ProcessWebhookInput): string {
  if (input.dataId) return String(input.dataId);
  const body = input.body as { data?: { id?: unknown }; id?: unknown } | undefined;
  const id = body?.data?.id ?? body?.id;
  return id === undefined || id === null ? "" : String(id);
}

export async function processMercadoPagoWebhook(
  input: ProcessWebhookInput
): Promise<ProcessWebhookResult> {
  const dataId = extractDataId(input);

  // 1. Assinatura SEMPRE primeiro: nada é consultado nem processado sem ela.
  const valid = verifyMercadoPagoSignature({
    secret: input.secret,
    signatureHeader: input.signatureHeader,
    requestId: input.requestId,
    dataId,
  });

  if (!valid) {
    input.logError("webhook MP: assinatura inválida");
    return { status: 401, body: { error: "Assinatura inválida" } };
  }

  // 2. Tópico -> recurso. Desconhecido: ack sem processar.
  const resourcePath = resolveMercadoPagoResource({
    topic: input.topic,
    dataId,
    action: input.action ?? null,
    body: input.body,
  });

  if (!resourcePath) {
    return { status: 200, body: { received: true, ignored: true } };
  }

  // 3. Consulta o recurso no MP. Falha aqui é transitória -> 500 (retry).
  let resource: unknown;
  try {
    resource = await input.fetchResource(resourcePath);
  } catch (err) {
    input.logError(
      `webhook MP: falha ao consultar ${resourcePath}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return { status: 500, body: { error: "Falha ao consultar o Mercado Pago" } };
  }

  // 4. Processa. Erro NÃO marca como processado: o MP reenvia.
  try {
    await input.processEvent(resource);
  } catch (err) {
    input.logError(
      `webhook MP: erro ao processar ${resourcePath}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return { status: 500, body: { error: "Falha ao processar o evento" } };
  }

  // 5. Só depois do sucesso marca como processado.
  try {
    await input.markProcessed();
  } catch (err) {
    // O crédito já foi aplicado (idempotente). Loga, mas devolve 200:
    // um 500 aqui faria o MP reenviar um evento já aplicado.
    input.logError(
      `webhook MP: processado, mas falha ao marcar log: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  return { status: 200, body: { received: true } };
}
