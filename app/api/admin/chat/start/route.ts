import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";

/**
 * POST /api/admin/chat/start
 *
 * O administrador inicia uma conversa com qualquer cadastrado
 * (cliente em `profiles`, parceiro em `partners`).
 *
 * Body: { kind: "cliente" | "parceiro", target_id: string, content: string }
 *
 * Regras:
 * - Autorização: public.is_admin() (G2), avaliada no servidor.
 * - `partner_id` sempre referencia public.partners(id) (G1).
 * - Se a pessoa já tem uma conversa ABERTA (status <> 'encerrado'), ela é
 *   reutilizada e o admin assume o atendimento (status = 'com_admin').
 * - Caso contrário, uma nova sessão é criada.
 * - A escrita usa service_role: o RLS não permite o admin gravar em nome
 *   do cliente/parceiro.
 */

type StartKind = "cliente" | "parceiro";

export async function POST(req: NextRequest) {
  try {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    const { data: isAdmin, error: adminError } = await supabase.rpc("is_admin");
    if (adminError) {
      console.error("Erro ao validar is_admin:", adminError);
      return NextResponse.json(
        { error: "Não foi possível validar as permissões" },
        { status: 500 }
      );
    }
    if (isAdmin !== true) {
      return NextResponse.json(
        { error: "Acesso restrito a administradores" },
        { status: 403 }
      );
    }

    const admin = createAdminSupabase();
    if (!admin) {
      return NextResponse.json(
        { error: "Serviço indisponível no momento" },
        { status: 500 }
      );
    }

    const body = await req.json().catch(() => null);
    const kind = body?.kind as StartKind | undefined;
    const targetId =
      typeof body?.target_id === "string" ? body.target_id.trim() : "";
    const content = typeof body?.content === "string" ? body.content.trim() : "";

    if (kind !== "cliente" && kind !== "parceiro") {
      return NextResponse.json({ error: "Tipo de destinatário inválido" }, { status: 400 });
    }
    if (!targetId) {
      return NextResponse.json({ error: "Destinatário não informado" }, { status: 400 });
    }
    if (!content) {
      return NextResponse.json({ error: "Escreva a primeira mensagem" }, { status: 400 });
    }
    if (content.length > 4000) {
      return NextResponse.json(
        { error: "Mensagem muito longa (máximo 4000 caracteres)" },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();

    /* ---------------- CLIENTE ---------------- */
    if (kind === "cliente") {
      const { data: profile, error: profileError } = await admin
        .from("profiles")
        .select("id")
        .eq("id", targetId)
        .maybeSingle();

      if (profileError) throw profileError;
      if (!profile) {
        return NextResponse.json({ error: "Cliente não encontrado" }, { status: 404 });
      }

      const { data: existing, error: existingError } = await admin
        .from("chat_sessions")
        .select("id")
        .eq("user_id", targetId)
        .neq("status", "encerrado")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingError) throw existingError;

      let sessionId: string;

      if (existing?.id) {
        sessionId = existing.id;
        const { error } = await admin
          .from("chat_sessions")
          .update({
            status: "com_admin",
            admin_id: user.id,
            updated_at: now,
          })
          .eq("id", sessionId);
        if (error) throw error;
      } else {
        const { data: created, error } = await admin
          .from("chat_sessions")
          .insert({
            user_id: targetId,
            status: "com_admin",
            admin_id: user.id,
          })
          .select("id")
          .single();
        if (error) throw error;
        sessionId = created.id;
      }

      const { error: messageError } = await admin.from("chat_messages").insert({
        session_id: sessionId,
        sender: "admin",
        admin_id: user.id,
        content,
      });
      if (messageError) throw messageError;

      return NextResponse.json({ session_id: sessionId, kind });
    }

    /* ---------------- PARCEIRO ---------------- */
    const { data: partner, error: partnerError } = await admin
      .from("partners")
      .select("id")
      .eq("id", targetId)
      .maybeSingle();

    if (partnerError) throw partnerError;
    if (!partner) {
      return NextResponse.json({ error: "Parceiro não encontrado" }, { status: 404 });
    }

    const { data: existing, error: existingError } = await admin
      .from("partner_chat_sessions")
      .select("id")
      .eq("partner_id", targetId)
      .neq("status", "encerrado")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingError) throw existingError;

    let sessionId: string;

    if (existing?.id) {
      sessionId = existing.id;
      const { error } = await admin
        .from("partner_chat_sessions")
        .update({ status: "com_admin", updated_at: now })
        .eq("id", sessionId);
      if (error) throw error;
    } else {
      const { data: created, error } = await admin
        .from("partner_chat_sessions")
        .insert({
          partner_id: targetId,
          status: "com_admin",
          subject: "Conversa iniciada pela administração",
        })
        .select("id")
        .single();
      if (error) throw error;
      sessionId = created.id;
    }

    const { error: messageError } = await admin.from("partner_chat_messages").insert({
      session_id: sessionId,
      sender: "admin",
      content,
    });
    if (messageError) throw messageError;

    // Notificação in-app para o parceiro (tipo já liberado pela migration 20261122000002)
    const { error: notificationError } = await admin
      .from("partner_notifications")
      .insert({
        partner_id: targetId,
        type: "chat_admin_joined",
        title: "Novo atendimento",
        message: content.slice(0, 240),
        data: { session_id: sessionId },
      });
    if (notificationError) {
      console.error("Erro ao notificar parceiro:", notificationError);
    }

    return NextResponse.json({ session_id: sessionId, kind });
  } catch (error) {
    console.error("Erro ao iniciar conversa:", error);
    return NextResponse.json(
      { error: "Não foi possível iniciar a conversa" },
      { status: 500 }
    );
  }
}
