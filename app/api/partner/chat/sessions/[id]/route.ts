import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";

/**
 * DELETE /api/partner/chat/sessions/[id]
 *
 * Exclui uma sessão de chat do parceiro autenticado.
 * A RPC valida se a sessão pertence ao parceiro (ou se é admin).
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const sessionId = params.id;

    const { error } = await supabase.rpc("delete_partner_chat_session", {
      p_session_id: sessionId,
    });

    if (error) {
      console.error("Erro ao excluir sessão:", error);
      return NextResponse.json(
        { error: "Não foi possível excluir a conversa" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Erro ao excluir sessão:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor" },
      { status: 500 }
    );
  }
}