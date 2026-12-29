import { NextResponse } from "next/server";
import { notifyAdminNewOrder } from "@/lib/notify-server";
import { createServerSupabase } from "@/lib/supabase-server";

/**
 * POST /api/notifications/new-order
 * Body: { orderId: string }
 *
 * Notifica os administradores (push) sobre um novo pedido / agendamento.
 * Chamado pelo checkout logo após a criação do pedido.
 * Segurança: só o dono do pedido (ou um admin) pode disparar a notificação.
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

    const body = await req.json().catch(() => ({}));
    const orderId = body?.orderId;

    if (!orderId || typeof orderId !== "string") {
      return NextResponse.json(
        { error: "orderId é obrigatório" },
        { status: 400 }
      );
    }

    // Confere posse do pedido (ou se quem chama é admin)
    const { data: order } = await supabase
      .from("orders")
      .select("id, user_id")
      .eq("id", orderId)
      .maybeSingle();

    const { data: isAdmin } = await supabase.rpc("is_admin");
    const isOwner = order?.user_id === user.id;

    if (!order || (!isOwner && isAdmin !== true)) {
      return NextResponse.json(
        { error: "Pedido não encontrado ou sem permissão" },
        { status: 403 }
      );
    }

    // Notifica os admins (push). Não bloqueia a resposta em caso de falha.
    try {
      await notifyAdminNewOrder(orderId);
    } catch (notifyErr) {
      console.error("notifyAdminNewOrder falhou:", notifyErr);
    }

    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Erro interno";
    console.error("new-order notification error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}