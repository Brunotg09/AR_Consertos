import crypto from "crypto";

/**
 * Validação de assinatura de webhook do Mercado Pago.
 *
 * Formato documentado (https://www.mercadopago.com.br/developers/pt/docs/
 * subscriptions/additional-content/your-integrations/notifications/webhooks):
 *
 *   x-signature: ts=<ts>,v1=<hex>
 *   v1 = HMAC-SHA256(segredo, manifest)
 *   manifest = id:<data.id>;request-id:<x-request-id>;ts:<ts>;
 *
 * `data.id` alfanumérico é convertido para minúsculo antes de entrar no
 * manifest. A comparação usa sempre buffers do mesmo tamanho, então
 * `timingSafeEqual` nunca lança por divergência de comprimento.
 */

export interface SignatureParts {
  ts: string;
  v1: string;
}

export interface BuildManifestInput {
  dataId: string;
  requestId: string;
  ts: string;
}

export interface VerifySignatureInput {
  secret: string | undefined;
  signatureHeader: string | null;
  requestId: string;
  dataId: string;
}

const HEX_64 = /^[0-9a-f]{64}$/i;
const NUMERIC_TS = /^\d{1,15}$/;
// IDs aceitos pelo Mercado Pago: dígitos ou identificadores alfanuméricos.
const SAFE_ID = /^[0-9a-zA-Z_-]{1,128}$/;

/**
 * Normaliza o id do recurso: alfanumérico em minúsculo, numérico preservado.
 * Retorna null quando o id não é seguro para compor o manifest.
 */
export function normalizeMercadoPagoDataId(dataId: string): string | null {
  if (!dataId || !SAFE_ID.test(dataId)) return null;
  return /^[0-9]+$/.test(dataId) ? dataId : dataId.toLowerCase();
}

export function parseSignatureHeader(
  header: string | null | undefined
): SignatureParts | null {
  if (!header) return null;

  const parts = new Map<string, string>();
  for (const segment of header.split(",")) {
    const eq = segment.indexOf("=");
    if (eq <= 0) continue;
    const key = segment.slice(0, eq).trim().toLowerCase();
    const value = segment.slice(eq + 1).trim();
    if (key && value && !parts.has(key)) parts.set(key, value);
  }

  const ts = parts.get("ts");
  const v1 = parts.get("v1");
  if (!ts || !v1) return null;
  if (!NUMERIC_TS.test(ts)) return null;
  if (!HEX_64.test(v1)) return null;

  return { ts, v1: v1.toLowerCase() };
}

export function buildMercadoPagoManifest(input: BuildManifestInput): string {
  const { requestId, ts } = input;
  const dataId = normalizeMercadoPagoDataId(input.dataId);
  if (dataId === null) {
    throw new Error("dataId inválido para o manifest do Mercado Pago");
  }
  return `id:${dataId};request-id:${requestId};ts:${ts};`;
}

/**
 * Verifica a assinatura. Falha fechada: qualquer entrada ausente,
 * malformada ou segredo não configurado resulta em false, sem lançar.
 */
export function verifyMercadoPagoSignature(
  input: VerifySignatureInput
): boolean {
  const { secret, signatureHeader, requestId, dataId } = input;
  if (!secret) return false;

  const parts = parseSignatureHeader(signatureHeader);
  if (!parts) return false;
  if (!requestId) return false;

  let manifest: string;
  try {
    manifest = buildMercadoPagoManifest({ dataId, requestId, ts: parts.ts });
  } catch {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update(manifest)
    .digest();

  const received = Buffer.from(parts.v1, "hex");
  if (received.length !== expected.length) return false;

  return crypto.timingSafeEqual(received, expected);
}
