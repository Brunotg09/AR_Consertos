import { createClient } from "@supabase/supabase-js";
import { withCategoryMeta, type PushPayload } from "./push-templates";

/**
 * Envia Web Push direto no server (service role) — para webhooks e RPCs
 * que não têm sessão de usuário.
 * Requer: SUPABASE_SERVICE_ROLE_KEY, NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY
 */
export async function sendPushToUsers(
  userIds: string[],
  payload: Partial<PushPayload> & { title: string; message: string }
): Promise<number> {
  if (!userIds.length) return 0;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;

  if (!url || !serviceKey || !publicKey || !privateKey) return 0;

  try {
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: subs } = await admin
      .from("push_subscriptions")
      .select("id, token, subscription")
      .in("user_id", userIds);

    if (!subs?.length) return 0;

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

    const results = await Promise.allSettled(
      subs.map(async (s) => {
        try {
          const subObj =
            s.subscription ||
            (typeof s.token === "string" ? JSON.parse(s.token) : s.token);
          if (!subObj) return null;
          return await webpush.sendNotification(subObj, body);
        } catch (err: unknown) {
          // 404/410 = subscription morta (app desinstalado, dados limpos ou
          // endpoint invalidado pelo serviço de push). Remove a linha para
          // não acumular inscrições mortas que falham em todo envio.
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if ((statusCode === 404 || statusCode === 410) && s.id) {
            await admin.from("push_subscriptions").delete().eq("id", s.id);
          }
          return null;
        }
      })
    );
    return results.filter((r) => r.status === "fulfilled" && r.value).length;
  } catch {
    return 0;
  }
}
