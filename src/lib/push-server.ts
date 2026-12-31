import { createClient } from "@supabase/supabase-js";
import { withCategoryMeta, type PushPayload } from "./push-templates";

export interface PushDeliveryItem {
  id: string;
  userId: string;
  ok: boolean;
  statusCode?: number;
  error?: string;
  deleted?: boolean;
  endpointHost?: string;
}

export interface PushDeliverySummary {
  sent: number;
  total: number;
  failed: number;
  deleted: number;
  items: PushDeliveryItem[];
}

/**
 * Envia Web Push direto no server (service role) e retorna diagnóstico detalhado
 * por subscription (sucesso, status HTTP, erro e limpeza de 404/410).
 */
export async function sendPushToUsersDetailed(
  userIds: string[],
  payload: Partial<PushPayload> & { title: string; message: string }
): Promise<PushDeliverySummary> {
  const empty: PushDeliverySummary = { sent: 0, total: 0, failed: 0, deleted: 0, items: [] };
  if (!userIds.length) return empty;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;

  if (!url || !serviceKey || !publicKey || !privateKey) {
    console.error("[Push] Variáveis VAPID/Supabase ausentes no servidor");
    return empty;
  }

  try {
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: subs } = await admin
      .from("push_subscriptions")
      .select("id, user_id, token, subscription")
      .in("user_id", userIds);

    if (!subs?.length) return empty;

    const webpush = await import("web-push").then((m) => m.default || m);
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:contato@arconsertos.com.br",
      publicKey,
      privateKey
    );

    // Enriquece com metadados de categoria
    const enriched = withCategoryMeta({
      title: payload.title,
      message: payload.message,
      url: payload.url,
      icon: payload.icon,
      badge: payload.badge,
      image: payload.image,
      tag: payload.tag,
      category: payload.category,
      priority: payload.priority,
      actions: payload.actions,
      data: payload.data,
    });

    const body = JSON.stringify({
      title: enriched.title,
      message: enriched.message,
      body: enriched.message,
      url: enriched.url || "/",
      icon: enriched.icon,
      badge: enriched.badge,
      image: enriched.image,
      tag: enriched.tag,
      category: enriched.category,
      priority: enriched.priority,
      actions: enriched.actions,
      data: enriched.data,
    });

    const settled = await Promise.allSettled(
      subs.map(async (s): Promise<PushDeliveryItem> => {
        const id = String(s.id || "");
        const userId = String(s.user_id || "");
        let endpointHost: string | undefined;

        try {
          const subObj =
            s.subscription ||
            (typeof s.token === "string" ? JSON.parse(s.token) : s.token);
          if (!subObj || !subObj.endpoint) {
            if (id) {
              await admin.from("push_subscriptions").delete().eq("id", id);
            }
            return {
              id,
              userId,
              ok: false,
              error: "subscription inválida (sem endpoint)",
              deleted: Boolean(id),
            };
          }

          try {
            endpointHost = new URL(subObj.endpoint).host;
          } catch {
            endpointHost = "invalid-url";
          }

          await webpush.sendNotification(subObj, body);
          return { id, userId, ok: true, statusCode: 201, endpointHost };
        } catch (err: unknown) {
          const pushErr = err as { statusCode?: number; message?: string; body?: string };
          const statusCode = pushErr?.statusCode;
          const errMsg =
            (pushErr?.body && typeof pushErr.body === "string" ? pushErr.body.trim().slice(0, 120) : "") ||
            pushErr?.message ||
            String(err);
          let deleted = false;

          // 404/410 = subscription morta (app desinstalado, dados limpos ou
          // endpoint invalidado pelo serviço de push). Remove a linha para
          // não acumular inscrições mortas que falham em todo envio.
          if ((statusCode === 404 || statusCode === 410) && id) {
            await admin.from("push_subscriptions").delete().eq("id", id);
            deleted = true;
          }

          console.error(
            `[Push] Falha sub=${id.slice(0, 8)} user=${userId.slice(0, 8)} host=${endpointHost || "?"} status=${statusCode ?? "?"} deleted=${deleted}: ${errMsg}`
          );

          return { id, userId, ok: false, statusCode, error: errMsg, deleted, endpointHost };
        }
      })
    );

    const items = settled.map((r) =>
      r.status === "fulfilled"
        ? r.value
        : { id: "", userId: "", ok: false, error: String(r.reason) }
    );
    const sent = items.filter((i) => i.ok).length;
    const deleted = items.filter((i) => i.deleted).length;
    const failed = items.length - sent;

    return { sent, total: items.length, failed, deleted, items };
  } catch (err) {
    console.error("[Push] Erro geral em sendPushToUsersDetailed:", err);
    return empty;
  }
}

/**
 * Envia Web Push direto no server (service role) — para webhooks e RPCs
 * que não têm sessão de usuário.
 * Requer: SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY
 */
export async function sendPushToUsers(
  userIds: string[],
  payload: Partial<PushPayload> & { title: string; message: string }
): Promise<number> {
  const summary = await sendPushToUsersDetailed(userIds, payload);
  return summary.sent;
}
