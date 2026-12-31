import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";

export const dynamic = "force-dynamic";

/**
 * GET /api/partner/chat/messages?session_id=<uuid>
 *
 * Retorna as mensagens da sessão. A RPC verifica se a sessão pertence
 * ao parceiro autenticado (ou se o caller é admin).
 */
export async function GET(req: NextRequest) {
  try {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const sessionId = req.nextUrl.searchParams.get("session_id");
    if (!sessionId) {
      return NextResponse.json(
        { error: "session_id é obrigatório" },
        { status: 400 }
      );
    }

    const { data, error } = await supabase.rpc("get_partner_chat_messages", {
      p_session_id: sessionId,
    });

    if (error) {
      console.error("Erro ao carregar mensagens:", error);
      return NextResponse.json(
        { error: "Não foi possível carregar as mensagens" },
        { status: 500 }
      );
    }

    const messages = (data ?? []).map(
      (m: Record<string, unknown>) => ({
        id: m.id,
        sender: m.sender,
        content: m.content,
        read_by_admin: m.read_by_admin,
        read_by_partner: m.read_by_partner,
        created_at: m.created_at,
      })
    );

    return NextResponse.json({ messages });
  } catch (error) {
    console.error("Erro ao carregar mensagens:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor. Tente novamente." },
      { status: 500 }
    );
  }
}
