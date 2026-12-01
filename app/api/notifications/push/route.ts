import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { withCategoryMeta, type PushPayload } from "@/lib/push-templates";

/**
 * POST /api/notifications/push
 * Body: { title, message, userIds?, url?, icon?, tag?, category?, priority?, actions?, data? }
 * Envia Web Push para os usuários informados.
 * Config: NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
 */
export async function POST(req: Request) {
  try {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const body = await req.json();
    const title: string = body?.title || "A.R Consertos";
    const message: string = body?.message || "";
    const userIds: string[] | undefined = body?.userIds;
    const url: string = body?.url || "/";

    const targets = userIds?.length ? userIds : [user.id];

    const { data: subs } = await supabase
      .from("push_subscriptions")
      .select("token, subscription")
      .in("user_id", targets);

    if (!subs?.length) {
      return NextResponse.json({ ok: true, sent: 0, subscriptions: 0 });
    }

    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    const subject = process.env.VAPID_SUBJECT || "mailto:contato@arconsertos.com.br";

    let sent = 0;
    if (publicKey && privateKey) {
      // Enriquece com metadados de categoria
      const enriched = withCategoryMeta({
        title,
        message,
        url,
        icon: body?.icon,
        badge: body?.badge,
        image: body?.image,
        tag: body?.tag,
        category: body?.category,
        priority: body?.priority,
        actions: body?.actions,
        data: body?.data,
      });

      const webpush = await import("web-push").then((m) => m.default || m);
      webpush.setVapidDetails(subject, publicKey, privateKey);

      const payload = JSON.stringify({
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
        subs.map((s) => {
          try {
            const subObj =
              s.subscription ||
              (typeof s.token === "string" ? JSON.parse(s.token) : s.token);
            if (!subObj) return Promise.resolve(null);
            return webpush.sendNotification(subObj, payload);
          } catch {
            return Promise.resolve(null);
          }
        })
      );
      sent = results.filter((r) => r.status === "fulfilled" && r.value).length;
    }

    return NextResponse.json({ ok: true, sent, subscriptions: subs.length });
  } catch {
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}
