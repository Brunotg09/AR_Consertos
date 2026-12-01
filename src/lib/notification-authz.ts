/**
 * Regras de autorização das notificações.
 *
 * Dois problemas fechados aqui:
 *  1. `payment_received` era aceito pela rota pública de eventos: um
 *     cliente podia disparar "pagamento recebido" para o parceiro sem
 *     pagar. Eventos financeiros só nascem no webhook.
 *  2. A rota de chat aceitava `sender` e `adminId` do corpo e não
 *     conferia participação na sessão: qualquer autenticado se passava
 *     por admin e notificava sessões de terceiros.
 */

/** Eventos que um usuário autenticado PODE disparar. */
export const CLIENT_NOTIFICATION_EVENTS = [
  "offer_accepted",
  "service_completed",
  "service_started",
  "service_cancelled",
] as const;

export type ClientNotificationEvent = (typeof CLIENT_NOTIFICATION_EVENTS)[number];

/** Eventos que só o servidor dispara (webhook/rotinas de cobrança). */
export const SERVER_ONLY_NOTIFICATION_EVENTS = ["payment_received"] as const;

export function isClientNotificationEvent(
  event: string
): event is ClientNotificationEvent {
  return (CLIENT_NOTIFICATION_EVENTS as readonly string[]).includes(event);
}

export function isServerOnlyNotificationEvent(event: string): boolean {
  return (SERVER_ONLY_NOTIFICATION_EVENTS as readonly string[]).includes(event);
}

/**
 * O remetente é SEMPRE derivado da sessão, nunca do corpo da requisição.
 * `notifyChatMessage` só conhece "admin" | "user".
 */
export function resolveChatSender(isAdmin: boolean): "admin" | "user" {
  return isAdmin ? "admin" : "user";
}

export interface ChatParticipationInput {
  userId: string;
  isAdmin: boolean;
  /** user_id do cliente dono da sessão. */
  sessionUserId?: string | null;
  /** user_id do parceiro vinculado à sessão. */
  sessionPartnerUserId?: string | null;
  /** ids de administradores já vinculados à sessão. */
  sessionAdminIds?: readonly string[];
}

/** Só participa da conversa quem é admin, o cliente ou o parceiro dela. */
export function canPostToChatSession(input: ChatParticipationInput): boolean {
  if (!input.userId) return false;
  if (input.isAdmin) return true;

  if (input.sessionUserId && input.sessionUserId === input.userId) return true;
  if (input.sessionPartnerUserId && input.sessionPartnerUserId === input.userId)
    return true;
  if (input.sessionAdminIds?.includes(input.userId)) return true;

  return false;
}
