import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { notifyAdminInternalAlert } from "@/lib/notify-server";

/**
 * POST /api/partner/chat/escalate
 * Body: { session_id: string }
 *
 * Escala o chat do parceiro para atendimento humano:
 *   1. status -> 'aguardando_admin' (RPC valida a posse da sessão)
 *   2. notificação push para todos os admins
 *   3. notificação in-app para o próprio parceiro
 *
 * Guardrail G8: identidade do parceiro resolvida no servidor.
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

    if (!sessionId) {
      return NextResponse.json(
        { error: "session_id é obrigatório" },
        { status: 400 }
      );
    }

    const { data: partner, error: partnerError } = await supabase
      .from("partners")
      .select("id, full_name")
      .eq("user_id", user.id)
      .eq("active", true)
      .maybeSingle();

    if (partnerError) {
      console.error("Erro ao identificar parceiro para escalação:", partnerError);
      return NextResponse.json(
        { error: "Não foi possível identificar seu parceiro" },
        { status: 500 }
      );
    }

    if (!partner) {
      return NextResponse.json(
        { error: "Nenhum parceiro ativo encontrado para esta conta" },
        { status: 403 }
      );
    }

    // Valida posse + muda status (a RPC já bloqueia sessão de outro parceiro)
    const { data: escalated, error } = await supabase.rpc(
      "escalate_partner_chat_session",
      { p_session_id: sessionId }
    );

    if (error) {
      console.error("Erro ao escalar chat do parceiro:", error);
      return NextResponse.json(
        { error: "Não foi possível chamar o administrador" },
        { status: 500 }
      );
    }

    const ok = escalated === true || escalated === "t" || Array.isArray(escalated);
    if (!ok) {
      return NextResponse.json(
        {
          error:
            "Esta conversa já está em atendimento ou não pertence a você.",
        },
        { status: 400 }
      );
    }

    // Notifica os admins (push) — fire and forget
    try {
      await notifyAdminInternalAlert({
        title: "Parceiro aguardando suporte",
        message: `${partner.full_name} solicitou atendimento humano no chat.`,
        url: "/private/parceiros/chat",
      });
    } catch (pushError) {
      console.error("Erro ao notificar admins (push):", pushError);
    }

    // Notificação in-app para o parceiro. A tabela não possui policy de
    // INSERT para o parceiro, então a gravação usa o client server-only.
    try {
      const adminSupabase = createAdminSupabase();
      if (!adminSupabase) {
        console.error("SUPABASE_SERVICE_ROLE_KEY ausente; notificação in-app não criada");
      } else {
        const { error: notificationError } = await adminSupabase
          .from("partner_notifications")
          .insert({
            partner_id: partner.id,
            type: "chat_admin_waiting",
            title: "Administrador avisado",
            message:
              "Sua solicitação de atendimento foi enviada. Um administrador responderá em breve.",
            data: { session_id: sessionId },
          });

        if (notificationError) {
          console.error("Erro ao criar notificação in-app:", notificationError);
        }
      }
    } catch (notifyError) {
      console.error("Erro ao criar notificação in-app:", notifyError);
    }

    return NextResponse.json({ success: true, status: "aguardando_admin" });
  } catch (error) {
    console.error("Erro na escalação do chat:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor. Tente novamente." },
      { status: 500 }
    );
  }
}
