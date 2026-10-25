import { NextResponse } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { sendPushToUsers } from "@/lib/push-server";

/**
 * POST /api/notifications/cron/schedule-reminders
 *
 * Chamado uma vez por dia pelo cron — pg_cron (pg_net) do Supabase ou o
 * Vercel Cron, ambos com o mesmo segredo. Faz duas coisas, nesta ordem:
 *   1. roda `sync_schedule_notifications()` (materializa/apaga os lembretes);
 *   2. manda Web Push para as linhas com `push_sent_at` nulo e as marca como
 *      enviadas — inclusive as de quem não tem subscription, para não re-tentar
 *      todo dia.
 *
 * Auth: comparação simples de segredo. Sem `CRON_SECRET` no ambiente ou com
 * header diferente → 401 e nada acontece (é o caminho normal quando o job roda
 * sem o segredo gravado no Vault).
 */
export async function POST(req: Request) {
  try {
    // Dois formatos aceitos: `x-cron-secret` (pg_cron via pg_net) e
    // `Authorization: Bearer` (Vercel Cron, que manda esse header automático
    // quando CRON_SECRET está no ambiente). Mesmo valor nos dois.
    const header =
      req.headers.get("x-cron-secret") ??
      (req.headers.get("authorization") || "")
        .replace(/^Bearer\s+/i, "")
        .trim();
    const esperado = process.env.CRON_SECRET;

    if (!header || !esperado || header !== esperado) {
      return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
    }

    const admin = createAdminSupabase();
    if (!admin) {
      return NextResponse.json(
        { error: "service role não configurado" },
        { status: 500 }
      );
    }

    const { data: sync, error: syncError } = await admin.rpc(
      "sync_schedule_notifications"
    );
    if (syncError) {
      return NextResponse.json({ error: syncError.message }, { status: 500 });
    }

    const { data: pendentes, error: selectError } = await admin
      .from("schedule_notifications")
      .select("id, user_id, order_id, title, body")
      .is("push_sent_at", null)
      .order("due_date", { ascending: true })
      .limit(200);

    if (selectError) {
      return NextResponse.json({ error: selectError.message }, { status: 500 });
    }

    const linhas = pendentes || [];
    let enviadas = 0;

    for (const linha of linhas) {
      enviadas += await sendPushToUsers([linha.user_id as string], {
        title: linha.title as string,
        message: linha.body as string,
        url: `/private/pedidos?pedido=${linha.order_id as string}`,
      });
    }

    // Marca TODAS as processadas, mesmo as que não tinham subscription
    if (linhas.length > 0) {
      const { error: updateError } = await admin
        .from("schedule_notifications")
        .update({ push_sent_at: new Date().toISOString() })
        .in("id", linhas.map((l) => l.id as string));

      if (updateError) {
        return NextResponse.json({ error: updateError.message }, { status: 500 });
      }
    }

    console.log("[cron/lembretes]", { sync, pendentes: linhas.length, enviadas });

    return NextResponse.json({
      ok: true,
      sync,
      push: enviadas,
      pendentes: linhas.length,
    });
  } catch (e) {
    console.error("[cron/lembretes] erro", e);
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}
