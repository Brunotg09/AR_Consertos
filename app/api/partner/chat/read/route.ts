import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";

/**
 * POST /api/partner/chat/read
 * Body: { session_id: string, reader: 'partner' | 'admin' }
 *
 * Marca as mensagens da sessão como lidas para o leitor informado.
 * A RPC valida a posse da sessão.
 */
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
    const sessionId: string | null = body?.session_id ?? null;
    const reader: string = body?.reader ?? "partner";

    if (!sessionId) {
      return NextResponse.json(
        { error: "session_id é obrigatório" },
        { status: 400 }
      );
    }

    if (reader !== "partner" && reader !== "admin") {
      return NextResponse.json({ error: "Leitor inválido" }, { status: 400 });
    }

    const { error } = await supabase.rpc("mark_partner_chat_read", {
      p_session_id: sessionId,
      p_reader: reader,
    });

    if (error) {
      console.error("Erro ao marcar mensagens como lidas:", error);
      return NextResponse.json(
        { error: "Não foi possível marcar como lida" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Erro ao marcar como lida:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor. Tente novamente." },
      { status: 500 }
    );
  }
}
