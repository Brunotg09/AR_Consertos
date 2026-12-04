/**
 * Roteamento dos tópicos de webhook do Mercado Pago para o endpoint correto
 * de consulta do recurso. Nada é consultado aqui: apenas o caminho é
 * resolvido; a chamada HTTP fica no route handler.
 *
 * Referências:
 * - payment            -> /v1/payments/{id}
 * - preapproval        -> /v1/preapprovals/{id}
 * - subscription_preapproval -> /v1/preapprovals/{id}
 * - subscription_authorized_payment -> /authorized_payments/{id}
 */

export interface ResolveResourceInput {
  topic: string | null | undefined;
  dataId?: string | null;
  action?: string | null;
  body?: unknown;
}

const SAFE_ID = /^[0-9a-zA-Z_-]{1,128}$/;

type TopicRoute = (id: string) => string;

const ROUTES: Record<string, TopicRoute> = {
  payment: (id) => `/v1/payments/${id}`,
  preapproval: (id) => `/v1/preapprovals/${id}`,
  subscription_preapproval: (id) => `/v1/preapprovals/${id}`,
  subscription_authorized_payment: (id) => `/authorized_payments/${id}`,
  // disputa/chargeback (T4): o evento vira event_type='chargeback' no ledger
  chargeback: (id) => `/v1/chargebacks/${id}`,
};

/**
 * Extrai `data.id` do corpo quando o campo direto não veio preenchido.
 */
function extractDataId(input: ResolveResourceInput): string | null {
  if (input.dataId) return input.dataId;

  const body = input.body;
  if (body && typeof body === "object") {
    const data = (body as { data?: unknown }).data;
    if (data && typeof data === "object") {
      const id = (data as { id?: unknown }).id;
      if (typeof id === "string" || typeof id === "number") {
        return String(id);
      }
    }
  }
  return null;
}

/**
 * Devolve o caminho do recurso ou null quando o tópico não é suportado ou o
 * id é ausente/inválido. Também normaliza o tópico vindo de
 * `action` (ex.: `payment.created`) quando `topic` não é informado.
 */
export function resolveMercadoPagoResource(
  input: ResolveResourceInput
): string | null {
  let topic = (input.topic ?? "").trim().toLowerCase();
  if (!topic && input.action) {
    topic = input.action.split(".")[0].trim().toLowerCase();
  }

  const route = ROUTES[topic];
  if (!route) return null;

  const dataId = extractDataId(input);
  if (!dataId || !SAFE_ID.test(dataId)) return null;

  return route(dataId);
}
