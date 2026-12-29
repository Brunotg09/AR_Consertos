import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { sendPushToUsers } from "@/lib/push-server";

/**
 * POST /api/notifications/push
 * Body: { title, message, userIds?, url?, icon?, tag?, category?, priority?, actions?, data? }
 * Envia Web Push para os usuários informados.
 * Config: NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
 *
 * Delega para sendPushToUsers (service role): envio unificado com os
 * demais disparadores e limpeza automática de subscriptions expiradas (404/410).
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

    const sent = await sendPushToUsers(targets, {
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

    return NextResponse.json({ ok: true, sent });
  } catch {
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}
