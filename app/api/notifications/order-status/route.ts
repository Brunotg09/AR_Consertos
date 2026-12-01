import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { notifyOrderStatusChange } from "@/lib/notify-server";

export async function POST(req: NextRequest) {
  try {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const { data: isAdmin } = await supabase.rpc("is_admin");
    if (!isAdmin) {
      return NextResponse.json({ error: "Acesso negado" }, { status: 403 });
    }

    const body = await req.json();
    const { orderId, userId, newStatus } = body;

    if (!orderId || !newStatus) {
      return NextResponse.json({ error: "Dados incompletos" }, { status: 400 });
    }

    // Se userId não foi enviado diretamente, busca no banco pelo orderId
    let targetUserId = userId;
    if (!targetUserId) {
      const { data: order } = await supabase
        .from("orders")
        .select("user_id")
        .eq("id", orderId)
        .maybeSingle();

      targetUserId = order?.user_id;
    }

    if (targetUserId) {
      await notifyOrderStatusChange({
        orderId,
        userId: targetUserId,
        newStatus,
      });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro interno";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
