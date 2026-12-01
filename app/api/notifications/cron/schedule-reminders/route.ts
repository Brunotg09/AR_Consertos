import { sendPushToUsers } from "@/lib/push-server";
import { pushTemplates } from "@/lib/push-templates";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { NextResponse } from "next/server";

// Divide um array em chunks de tamanho fixo para processamento em batches paralelos
function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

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

    // Processar em batches de 10 em paralelo para evitar timeout do Vercel (10s no plano Hobby)
    // Sequencial com 200+ notificações poderia ultrapassar o limite de execução
    const batches = chunk(linhas, 10);
    for (const batch of batches) {
      const results = await Promise.all(
        batch.map((linha) => {
          // Usa template de agendamento para visual padronizado
          const payload = pushTemplates.schedule_reminder({
            orderRef: String(linha.order_id || "").slice(0, 6).toUpperCase(),
            kind: "hoje",
            serviceName: undefined,
          });

          // Preserva título/corpo originais que vieram do agendamento
          payload.title = (linha.title as string) || payload.title;
          payload.message = (linha.body as string) || payload.message;
          payload.url = `/private/pedidos?pedido=${linha.order_id as string}`;

          return sendPushToUsers([linha.user_id as string], payload);
        })
      );
      enviadas += results.reduce((s, n) => s + n, 0);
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

    // Retenção de 90 dias (parceiro + admin). Mesma regra da migration
    // 20261126000001_notifications_retention_90d.sql — aqui serve de
    // fallback caso o job pg_cron da migration não esteja agendado.
    // Só segunda (1) e quinta (4), igual ao job: 2x na semana basta.
    const diaSemana = new Date().getUTCDay();
    const apagarAgora = diaSemana === 1 || diaSemana === 4;
    let apagadas90d = 0;
    if (apagarAgora) {
      const corte = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
      const [delPartner, delSchedule] = await Promise.all([
        admin
          .from("partner_notifications")
          .delete()
          .lt("created_at", corte)
          .select("id"),
        admin
          .from("schedule_notifications")
          .delete()
          .lt("updated_at", corte)
          .select("id"),
      ]);
      if (delPartner.error) {
        console.warn("[cron/lembretes] limpeza partner_notifications:", delPartner.error.message);
      }
      if (delSchedule.error) {
        console.warn("[cron/lembretes] limpeza schedule_notifications:", delSchedule.error.message);
      }
      apagadas90d =
        (delPartner.data?.length ?? 0) + (delSchedule.data?.length ?? 0);
    }

    console.log("[cron/lembretes]", {
      sync,
      pendentes: linhas.length,
      enviadas,
      apagadas_90d: apagadas90d,
      dia: diaSemana,
    });

    return NextResponse.json({
      ok: true,
      sync,
      push: enviadas,
      pendentes: linhas.length,
      apagadas_90d: apagadas90d,
    });
  } catch (e) {
    console.error("[cron/lembretes] erro", e);
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}
