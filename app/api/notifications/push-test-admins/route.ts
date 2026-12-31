import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { sendPushToUsersDetailed } from "@/lib/push-server";
import { pushTemplates } from "@/lib/push-templates";
import { reportOperationalError } from "@/lib/system-event-store";

/**
 * POST /api/notifications/push-test-admins
 * Body: { template?, title?, message?, url?, ...dadosDoTemplate }
 * Envia Web Push para TODOS os dispositivos dos admins (user_roles.role = 'admin').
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

    // Verificar se é admin via RPC
    const { data: isAdmin } = await supabase.rpc("is_admin");
    if (isAdmin !== true) {
      return NextResponse.json({ error: "Acesso restrito a administradores" }, { status: 403 });
    }

    const body = await req.json().catch(() => ({}));
    const template = body?.template || "test";

    // Monta payload conforme o template escolhido
    let payload;
    switch (template) {
      case "service_offer_available":
        payload = pushTemplates.service_offer_available({
          category: body?.category || "Eletrônicos",
          expirationHours: body?.expirationHours || 24,
          commissionPercentage: body?.commissionPercentage ?? 15,
          serviceName: body?.serviceName,
          clientName: body?.clientName || "João da Silva",
          orderRef: body?.orderRef || "A1B2C3",
          estimatedValue: body?.estimatedValue ?? 149.9,
        });
        break;
      case "offer_accepted":
        payload = pushTemplates.offer_accepted({
          partnerName: body?.partnerName || "Carlos Parceiro",
          serviceName: body?.serviceName || "Troca de tela",
          orderRef: body?.orderRef || "A1B2C3",
        });
        break;
      case "service_started":
        payload = pushTemplates.service_started({
          partnerName: body?.partnerName || "Carlos Parceiro",
          serviceName: body?.serviceName || "Troca de tela",
          orderRef: body?.orderRef || "A1B2C3",
        });
        break;
      case "service_completed":
        payload = pushTemplates.service_completed({
          partnerName: body?.partnerName || "Carlos Parceiro",
          serviceName: body?.serviceName || "Troca de tela",
          orderRef: body?.orderRef || "A1B2C3",
        });
        break;
      case "payment_received":
        payload = pushTemplates.payment_received({
          clientName: body?.clientName || "João da Silva",
          amount: body?.amount || 149.9,
          partnerName: body?.partnerName,
        });
        break;
      case "chat_message":
        payload = pushTemplates.chat_message({
          senderName: body?.senderName || "Maria Cliente",
          content: body?.message || "Olá! Gostaria de saber o prazo do meu serviço.",
          fromAdmin: false,
          sessionId: body?.sessionId,
        });
        break;
      case "order_status":
        payload = pushTemplates.order_status({
          orderRef: body?.orderRef || "A1B2C3",
          status: body?.status || "pronto",
          description: body?.message,
        });
        break;
      case "new_order":
        payload = pushTemplates.new_order({
          orderRef: body?.orderRef || "A1B2C3",
          customerName: body?.customerName || "Cliente Teste",
          total: body?.total ?? 149.9,
          itemCount: body?.itemCount ?? 1,
          kind: body?.kind || "misto",
        });
        break;
      case "schedule_reminder":
        payload = pushTemplates.schedule_reminder({
          orderRef: body?.orderRef || "A1B2C3",
          clientName: body?.clientName || "João da Silva",
          kind: body?.kind || "hoje",
          serviceName: body?.serviceName || "Troca de tela",
        });
        break;
      case "admin_alert":
        payload = pushTemplates.admin_alert({
          title: body?.title || "Estoque baixo",
          message: body?.message || "Apenas 2 unidades de 'Troca de tela' restantes.",
          severity: body?.severity || "warn",
          url: body?.url,
        });
        break;
      default:
        payload = pushTemplates.test({
          message: body?.message,
          url: body?.url,
        });
    }

    // Overrides manuais
    if (body?.title) payload.title = body.title;
    if (body?.message && template === "test") payload.message = body.message;
    if (body?.url) payload.url = body.url;

    // Buscar todos os admin IDs via service role (para pegar todos, não só os da sessão)
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

    let adminIds: string[] = [];

    if (serviceKey && supabaseUrl) {
      // Usar service role para buscar todos os admins
      const { createClient } = await import("@supabase/supabase-js");
      const admin = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: admins } = await admin
        .from("user_roles")
        .select("user_id")
        .eq("role", "admin");
      adminIds = (admins || []).map((a) => a.user_id as string).filter(Boolean);
    } else {
      // Fallback: usar a sessão atual
      const { data: admins } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("role", "admin");
      adminIds = (admins || []).map((a) => a.user_id as string).filter(Boolean);
    }

    if (!adminIds.length) {
      return NextResponse.json({ ok: true, sent: 0, admins: 0, message: "Nenhum admin encontrado" });
    }

    // Diagnóstico: quais admins têm subscription?
    let withSubscription = 0;
    let totalSubscriptions = 0;
    const adminEmails: { email: string; hasSubscription: boolean }[] = [];

    if (serviceKey && supabaseUrl) {
      const { createClient } = await import("@supabase/supabase-js");
      const admin = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      // Buscar subscriptions dos admins
      const { data: subs } = await admin
        .from("push_subscriptions")
        .select("user_id")
        .in("user_id", adminIds);

      const subscribedIds = new Set((subs || []).map((s) => s.user_id as string));
      totalSubscriptions = subs?.length || 0;
      withSubscription = subscribedIds.size;

      // Buscar emails dos admins (via user_private)
      const { data: privates } = await admin
        .from("user_private")
        .select("id, email")
        .in("id", adminIds);

      for (const p of privates || []) {
        adminEmails.push({
          email: (p.email as string) || "desconhecido",
          hasSubscription: subscribedIds.has(p.id as string),
        });
      }
    }

    // Enviar push para todos os admins com diagnóstico detalhado
    const delivery = await sendPushToUsersDetailed(adminIds, payload);

    const perUser = new Map<string, { total: number; sent: number; failed: number; deleted: number }>();
    for (const item of delivery.items) {
      const cur = perUser.get(item.userId) || { total: 0, sent: 0, failed: 0, deleted: 0 };
      cur.total += 1;
      if (item.ok) cur.sent += 1;
      else cur.failed += 1;
      if (item.deleted) cur.deleted += 1;
      perUser.set(item.userId, cur);
    }

    const emailById = new Map<string, string>();
    if (serviceKey && supabaseUrl) {
      const { createClient } = await import("@supabase/supabase-js");
      const admin = createClient(supabaseUrl, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: privs } = await admin
        .from("user_private")
        .select("id, email")
        .in("id", adminIds);
      for (const p of privs || []) {
        emailById.set(p.id as string, (p.email as string) || "desconhecido");
      }
    }

    const enrichedDetail = adminEmails.map((a) => {
      const uid = Array.from(emailById.entries()).find(([, em]) => em === a.email)?.[0];
      const stats = uid ? perUser.get(uid) : undefined;
      return {
        ...a,
        subscriptions: stats?.total ?? 0,
        sent: stats?.sent ?? 0,
        failed: stats?.failed ?? 0,
        deleted: stats?.deleted ?? 0,
      };
    });

    const failures = delivery.items
      .filter((i) => !i.ok)
      .map((i) => ({
        email: emailById.get(i.userId) || i.userId.slice(0, 8),
        subId: i.id.slice(0, 8),
        host: i.endpointHost,
        statusCode: i.statusCode,
        error: i.error,
        deleted: i.deleted,
      }));

    const withoutSub = enrichedDetail.filter((a) => !a.hasSubscription).length;

    return NextResponse.json({
      ok: true,
      sent: delivery.sent,
      failed: delivery.failed,
      deleted: delivery.deleted,
      admins: adminIds.length,
      adminsWithSubscription: withSubscription,
      totalSubscriptions: delivery.total,
      adminsWithoutSubscription: withoutSub,
      detail: enrichedDetail,
      failures,
      message:
        delivery.sent > 0
          ? `Push enviado para ${delivery.sent}/${delivery.total} dispositivos (${withSubscription}/${adminIds.length} admins inscritos)`
          : "Nenhum dispositivo recebeu o push — os admins precisam acessar o site e permitir notificações",
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Erro interno";
    console.error("push-test-admins error:", msg);
    await reportOperationalError({
      source: "push",
      route: "/api/notifications/push-test-admins",
      error,
    });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
