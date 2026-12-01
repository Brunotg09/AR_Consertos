import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";

/**
 * GET /api/partner/chat/sessions
 *
 * Lista as sessões de chat do parceiro autenticado.
 * A RPC aplica o filtro por parceiro (RLS + verificação de acesso).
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

    const { data, error } = await supabase.rpc("get_partner_chat_sessions");

    if (error) {
      console.error("Erro ao listar sessões de chat:", error);
      return NextResponse.json(
        { error: "Não foi possível carregar suas conversas" },
        { status: 500 }
      );
    }

    const sessions = (data ?? []).map((s: Record<string, unknown>) => ({
      id: s.id,
      partner_id: s.partner_id,
      partner_name: s.partner_name,
      status: s.status,
      subject: s.subject,
      last_message: s.last_message,
      last_message_at: s.last_message_at,
      unread_for_partner: Number(s.unread_for_partner ?? 0),
      unread_for_admin: Number(s.unread_for_admin ?? 0),
      created_at: s.created_at,
      updated_at: s.updated_at,
    }));

    return NextResponse.json({ sessions });
  } catch (error) {
    console.error("Erro ao listar sessões:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor. Tente novamente." },
      { status: 500 }
    );
  }
}

/**
 * POST /api/partner/chat/sessions
 *
 * Cria uma nova sessão de chat para o parceiro autenticado.
 * Body: { subject?: string }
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
    const subject: string | null = body?.subject ?? null;

    const { data, error } = await supabase.rpc("create_partner_chat_session", {
      p_subject: subject,
    });

    if (error) {
      console.error("Erro ao criar sessão de chat:", error);
      return NextResponse.json(
        { error: "Não foi possível iniciar a conversa" },
        { status: 500 }
      );
    }

    const sessionId = Array.isArray(data) ? data[0] : data;

    return NextResponse.json({ session: { id: sessionId } });
  } catch (error) {
    console.error("Erro ao criar sessão:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor. Tente novamente." },
      { status: 500 }
    );
  }
}
