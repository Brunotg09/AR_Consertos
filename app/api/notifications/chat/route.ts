import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { notifyChatMessage } from "@/lib/notify-server";
import {
  canPostToChatSession,
  resolveChatSender,
} from "@/lib/notification-authz";

export async function POST(req: NextRequest) {
  try {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const body = await req.json();
    // `sender` e `adminId` NÃO são mais lidos do corpo: eram o vetor de
    // spoofing (qualquer um se passava por admin).
    const { sessionId, content } = body;

    if (
      !sessionId ||
      typeof content !== "string" ||
      content.trim().length === 0
    ) {
      return NextResponse.json({ error: "Dados incompletos" }, { status: 400 });
    }

    const { data: isAdmin } = await supabase.rpc("is_admin");

    const { data: session, error: sessionError } = await supabase
      .from("chat_sessions")
      .select("id, user_id, admin_id")
      .eq("id", sessionId)
      .maybeSingle();

    if (sessionError) {
      return NextResponse.json({ error: "Erro ao validar a conversa" }, { status: 500 });
    }

    if (!session) {
      return NextResponse.json({ error: "Conversa não encontrada" }, { status: 404 });
    }

    // Participação: antes qualquer autenticado notificava qualquer sessão.
    const allowed = canPostToChatSession({
      userId: user.id,
      isAdmin: isAdmin === true,
      sessionUserId: session.user_id,
      sessionAdminIds: session.admin_id ? [session.admin_id] : [],
    });

    if (!allowed) {
      return NextResponse.json(
        { error: "Você não participa desta conversa" },
        { status: 403 }
      );
    }

    await notifyChatMessage({
      sessionId,
      sender: resolveChatSender(isAdmin === true),
      content: content.slice(0, 2000),
      adminId: session.admin_id || (isAdmin === true ? user.id : null),
    });

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro interno";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
