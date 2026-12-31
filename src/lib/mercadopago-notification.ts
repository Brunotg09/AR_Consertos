/**
 * Resolução da `notification_url` enviada ao Mercado Pago.
 *
 * O MP recusa `notification_url` sem HTTPS (ex.: http://localhost), o que
 * quebrava a geração do PIX em desenvolvimento. Em produção/Vercel usamos,
 * nesta ordem: `MP_WEBHOOK_URL`, domínio de produção da Vercel, URL do
 * deployment, cabeçalhos do proxy e, por fim, a própria URL da requisição.
 * Se nenhuma candidata for HTTPS válida, devolvemos null e o pagamento é
 * criado SEM `notification_url` (o MP aceita; o webhook do painel continua
 * valendo, se configurado).
 */

const WEBHOOK_PATH = "/api/mercadopago/webhook";
const MAX_NOTIFICATION_URL = 512;

export interface NotificationUrlSources {
  configured?: string | null;
  vercelProductionUrl?: string | null;
  vercelUrl?: string | null;
  /** `production` | `preview` | `development` (env VERCEL_ENV). */
  vercelEnv?: string | null;
  forwardedProto?: string | null;
  forwardedHost?: string | null;
  requestUrl?: string | null;
}

function normalizeHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  if (!first) return null;
  try {
    // Se vier como URL completa, aproveita o host.
    if (/^https?:\/\//i.test(first)) return new URL(first).host;
  } catch {
    return null;
  }
  // Rejeita espaços/caracteres que não existem em host:porta.
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(first)) return null;
  return first;
}

function buildHttpsWebhookUrl(hostOrUrl: string | null | undefined): string | null {
  if (!hostOrUrl) return null;
  const trimmed = hostOrUrl.trim();
  if (!trimmed) return null;

  try {
    const candidate = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(`https://${trimmed}`);
    if (candidate.protocol !== "https:") return null;
    if (candidate.hostname === "localhost" || candidate.hostname === "127.0.0.1") {
      return null;
    }
    if (!candidate.pathname || candidate.pathname === "/") {
      candidate.pathname = WEBHOOK_PATH;
    }
    candidate.search = "";
    candidate.hash = "";
    const url = candidate.toString();
    return url.length <= MAX_NOTIFICATION_URL ? url : null;
  } catch {
    return null;
  }
}

export function resolveMercadoPagoNotificationUrl(
  sources: NotificationUrlSources
): string | null {
  const configured = buildHttpsWebhookUrl(sources.configured);
  if (configured) return configured;

  // Em preview, o webhook precisa chamar o PRÓPRIO deployment (que tem as
  // envs de teste); o domínio de produção pode estar com chaves de produção.
  const vercelCandidates =
    (sources.vercelEnv || "").toLowerCase() === "preview"
      ? [sources.vercelUrl, sources.vercelProductionUrl]
      : [sources.vercelProductionUrl, sources.vercelUrl];
  for (const candidate of vercelCandidates) {
    const resolved = buildHttpsWebhookUrl(candidate);
    if (resolved) return resolved;
  }

  const forwardedProto = (sources.forwardedProto || "").split(",")[0]?.trim().toLowerCase();
  const forwardedHost = normalizeHost(sources.forwardedHost);
  if (forwardedProto === "https" && forwardedHost) {
    const fromProxy = buildHttpsWebhookUrl(`https://${forwardedHost}${WEBHOOK_PATH}`);
    if (fromProxy) return fromProxy;
  }

  try {
    if (!sources.requestUrl) return null;
    const reqUrl = new URL(sources.requestUrl);
    if (reqUrl.protocol !== "https:") return null;
    return buildHttpsWebhookUrl(`${reqUrl.origin}${WEBHOOK_PATH}`);
  } catch {
    return null;
  }
}
