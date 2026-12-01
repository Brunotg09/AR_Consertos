import { NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { notifyPartnerEvent } from "@/lib/notify-server";
import {
  isClientNotificationEvent,
  isServerOnlyNotificationEvent,
} from "@/lib/notification-authz";

/**
 * POST /api/notifications/event
 * Body: { event: 'offer_accepted'|'service_completed'|'service_started'|'service_cancelled', serviceOrderId, extra? }
 * Resolve alvos (admin/cliente) server-side e envia push.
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
    const event = body?.event as string;
    const serviceOrderId = body?.serviceOrderId as string;

    if (!serviceOrderId || !event) {
      return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
    }

    // Evento financeiro NUNCA vem do cliente: um usuário podia disparar
    // "pagamento recebido" para o parceiro sem ter pago. Só o webhook
    // (service_role) origina esse evento.
    if (isServerOnlyNotificationEvent(event)) {
      return NextResponse.json(
        { error: "Este evento é emitido apenas pelo servidor" },
        { status: 403 }
      );
    }

    if (!isClientNotificationEvent(event)) {
      return NextResponse.json({ error: "Evento inválido" }, { status: 400 });
    }

    // Autorização: o usuário precisa ser o parceiro, dono do pedido ou admin
    const { data: so } = await supabase
      .from("service_orders")
      .select("id, order_id, accepted_by, partner_id, technician_id")
      .eq("id", serviceOrderId)
      .maybeSingle();

    if (!so) {
      return NextResponse.json({ error: "OS não encontrada" }, { status: 404 });
    }

    let isAuthorized = false;
    const { data: isAdmin } = await supabase.rpc("is_admin");
    if (isAdmin === true) isAuthorized = true;

    if (!isAuthorized && so.order_id) {
      const { data: order } = await supabase
        .from("orders")
        .select("user_id")
        .eq("id", so.order_id)
        .maybeSingle();
      if (order?.user_id === user.id) isAuthorized = true;
    }

    if (!isAuthorized) {
      const partnerId = so.accepted_by || so.partner_id;
      if (partnerId) {
        const { data: partner } = await supabase
          .from("partners")
          .select("user_id")
          .eq("id", partnerId)
          .maybeSingle();
        if (partner?.user_id === user.id) isAuthorized = true;
      }
    }

    if (!isAuthorized && so.technician_id === user.id) {
      isAuthorized = true;
    }

    if (!isAuthorized) {
      return NextResponse.json({ error: "Não autorizado" }, { status: 403 });
    }

    await notifyPartnerEvent(event as never, serviceOrderId, body?.extra);

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Erro interno" }, { status: 500 });
  }
}
