import "@/server/server-only"; // segredos: só no servidor
import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextRequest, NextResponse } from "next/server";
import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  PARTNER_SYSTEM_PROMPT,
  buildPartnerContext,
  getPartnerAiLimit,
} from "@/lib/partner-chat-prompt";

// ============================================================
// Chat do PARCEIRO — Gemini (rota isolada do chat público)
// Guardrail G3: NÃO alterar app/api/chat/route.ts
// Guardrail G8: identidade e role resolvidos no servidor
// ============================================================

const GEMINI_MODELS = [
  "gemini-3.1-flash-lite",   // 1º: 500 RPD grátis ✅
  "gemini-3.5-flash-lite",   // 2º: 500 RPD grátis ✅
  "gemini-2.5-flash-lite",   // 3º: 20 RPD (fallback)
  "gemini-2.5-flash",        // 4º: 20 RPD
  "gemini-3-flash",          // 5º: 20 RPD
  "gemini-3.5-flash",        // 6º: 20 req/dia
];

const RATE_LIMIT_MAX = 20; // requests por minuto (parceiro)
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const record = rateLimitMap.get(key);

  if (!record || now > record.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }

  if (record.count >= RATE_LIMIT_MAX) return false;

  record.count++;
  return true;
}

/** Gera a resposta da IA com fallback entre modelos. */
async function callGemini(prompt: string): Promise<string | null> {
  const apiKey = process.env.ARC_SYS_VISION_KEY;
  if (!apiKey) return null;

  const genAI = new GoogleGenerativeAI(apiKey);

  for (const modelName of GEMINI_MODELS) {
    try {
      const model = genAI.getGenerativeModel({ model: modelName });
      const result = await model.generateContent(prompt);
      const response = await result.response;
      const text = response.text();
      if (text) return text;
    } catch {
      continue; // tenta o próximo modelo
    }
  }

  return null;
}

export async function POST(req: NextRequest) {
  try {
    // ---- 1. Autenticação (server-side) ----
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
    }

    // ---- 2. Parceiro derivado do servidor (nunca do body) ----
    const { data: partner, error: partnerError } = await supabase
      .from("partners")
      .select("id, full_name")
      .eq("user_id", user.id)
      .eq("active", true)
      .maybeSingle();

    if (partnerError) {
      console.error("Erro ao buscar parceiro:", partnerError);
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

    // O client service_role é usado somente no servidor para gravar a
    // resposta da IA. O parceiro nunca pode enviar mensagens como "bot".
    const adminSupabase = createAdminSupabase();
    if (!adminSupabase) {
      console.error("SUPABASE_SERVICE_ROLE_KEY ausente no servidor");
      return NextResponse.json(
        { error: "O chat está temporariamente indisponível" },
        { status: 503 }
      );
    }

    // ---- 3. Rate limit por usuário ----
    if (!checkRateLimit(user.id)) {
      return NextResponse.json(
        { error: "Muitas requisições. Aguarde um momento." },
        { status: 429 }
      );
    }

    // ---- 4. Payload ----
    const body = await req.json();
    const message: string = (body?.message ?? "").toString().trim();
    const sessionId: string | null = body?.session_id ?? null;

    if (!message) {
      return NextResponse.json({ error: "Mensagem vazia" }, { status: 400 });
    }

    if (message.length > 4000) {
      return NextResponse.json(
        { error: "Mensagem muito longa (máximo 4000 caracteres)" },
        { status: 400 }
      );
    }

    // ---- 5. Sessão (retoma ou cria via RPC) ----
    let activeSessionId = sessionId;
    let sessionStatus: "bot" | "aguardando_admin" | "com_admin" | "encerrado" =
      "bot";

    if (!activeSessionId) {
      const { data: newSession, error: sessionError } = await supabase.rpc(
        "create_partner_chat_session",
        { p_subject: null }
      );

      if (sessionError || !newSession) {
        console.error("Erro ao criar sessão de chat:", sessionError);
        return NextResponse.json(
          { error: "Não foi possível iniciar o chat" },
          { status: 500 }
        );
      }

      activeSessionId = Array.isArray(newSession) ? newSession[0] : newSession;
    } else {
      // A posse é validada no servidor. O client service_role não é usado
      // para decidir autorização: o partner_id vem do usuário autenticado.
      const { data: chatSession, error: sessionLookupError } = await adminSupabase
        .from("partner_chat_sessions")
        .select("id, partner_id, status")
        .eq("id", activeSessionId)
        .maybeSingle();

      if (sessionLookupError) {
        console.error("Erro ao validar sessão de chat:", sessionLookupError);
        return NextResponse.json(
          { error: "Não foi possível validar a conversa" },
          { status: 500 }
        );
      }

      if (!chatSession || chatSession.partner_id !== partner.id) {
        return NextResponse.json(
          { error: "Sessão de chat não encontrada" },
          { status: 404 }
        );
      }

      sessionStatus = chatSession.status;
    }

    if (typeof activeSessionId !== "string" || !activeSessionId) {
      return NextResponse.json(
        { error: "Não foi possível iniciar o chat" },
        { status: 500 }
      );
    }

    if (sessionStatus === "encerrado") {
      return NextResponse.json(
        { error: "Esta conversa foi encerrada" },
        { status: 409 }
      );
    }

    // ---- 6. Quota de IA do plano (somente quando a IA responderá) ----
    const aiLimit = await getPartnerAiLimit(supabase, partner.id);
    type QuotaResult = {
      allowed?: boolean;
      used?: number;
      limit_value?: number;
    };
    let quotaRow: QuotaResult | null = null;

    if (sessionStatus === "bot") {
      const { data: quota, error: quotaError } = await supabase.rpc(
        "consume_partner_ai_quota",
        { p_limit: aiLimit }
      );

      if (quotaError) {
        console.error("Erro ao consumir quota de IA:", quotaError);
        return NextResponse.json(
          { error: "Não foi possível verificar seu limite de IA" },
          { status: 500 }
        );
      }

      quotaRow = (Array.isArray(quota) ? quota[0] : quota) as QuotaResult | null;

      if (quotaRow && quotaRow.allowed === false) {
        return NextResponse.json(
          {
            error:
              "Limite diário de IA atingido. Tente novamente mais tarde.",
            code: "AI_LIMIT_EXCEEDED",
            usage: {
              used: quotaRow.used,
              limit: quotaRow.limit_value,
            },
          },
          { status: 429 }
        );
      }
    }

    // ---- 7. Persiste mensagem do parceiro ----
    const { error: savePartnerMsgError } = await supabase.rpc(
      "send_partner_chat_message",
      {
        p_session_id: activeSessionId,
        p_sender: "partner",
        p_content: message,
      }
    );

    if (savePartnerMsgError) {
      console.error("Erro ao salvar mensagem do parceiro:", savePartnerMsgError);
      return NextResponse.json(
        { error: "Não foi possível enviar sua mensagem" },
        { status: 500 }
      );
    }

    // Atualiza o "último movimento" da conversa para o painel do admin
    // reordenar a lista (fallback quando o Realtime não está ativo).
    await adminSupabase
      .from("partner_chat_sessions")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", activeSessionId);

    // Se um admin já assumiu a conversa, a mensagem fica com o humano e
    // nenhuma chamada/quota de IA é realizada.
    if (sessionStatus !== "bot") {
      return NextResponse.json({
        content: "",
        session_id: activeSessionId,
        delivered_to: "admin",
      });
    }

    // ---- 8. Monta prompt com contexto real do painel ----
    const context = await buildPartnerContext(supabase, partner.id);

    // A posse da sessão já foi validada acima. A leitura direta evita que
    // uma falha da RPC de listagem impeça a IA de responder.
    const { data: history, error: historyError } = await adminSupabase
      .from("partner_chat_messages")
      .select("id, sender, content, created_at")
      .eq("session_id", activeSessionId)
      .order("created_at", { ascending: true })
      .limit(20);

    if (historyError) {
      console.error("Erro ao carregar histórico para a IA:", historyError);
    }

    const historyText = (history ?? [])
      .slice(-10)
      .map((m: { sender: string; content: string }) => {
        const role =
          m.sender === "partner"
            ? "Parceiro"
            : m.sender === "admin"
              ? "Administrador"
              : "Assistente";
        return `${role}: ${String(m.content ?? "").slice(0, 800)}`;
      })
      .join("\n\n");

    const prompt = `${PARTNER_SYSTEM_PROMPT}

# CONTEXTO ATUAL DO PAINEL DESTE PARCEIRO
${context}

# HISTÓRICO DA CONVERSA
${historyText}

# MENSAGEM ATUAL DO PARCEIRO
Parceiro: ${message}

Assistente:`;

    // ---- 9. Chama a IA (com fallback entre modelos) ----
    const reply = await callGemini(prompt);

    if (!reply) {
      return NextResponse.json(
        {
          error:
            "O serviço de IA está temporariamente indisponível. Use o botão “Falar com Admin” para falar com um atendente.",
          session_id: activeSessionId,
        },
        { status: 503 }
      );
    }

    // ---- 10. Persiste resposta do bot (somente server-side) ----
    // O RPC de mensagens exige admin para sender='bot'. Como esta resposta
    // foi gerada pelo servidor, a gravação é feita com service_role depois
    // de a posse da sessão ter sido validada.
    const { error: saveBotMsgError } = await adminSupabase
      .from("partner_chat_messages")
      .insert({
        session_id: activeSessionId,
        sender: "bot",
        content: reply,
      });

    if (saveBotMsgError) {
      console.error("Erro ao salvar resposta do bot:", saveBotMsgError);
      return NextResponse.json(
        {
          error:
            "A resposta foi gerada, mas não foi possível salvá-la. Tente novamente.",
          session_id: activeSessionId,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      content: reply,
      session_id: activeSessionId,
      usage: {
        used: quotaRow?.used ?? null,
        limit: quotaRow?.limit_value ?? aiLimit,
      },
    });
  } catch (error) {
    console.error("Erro no chat do parceiro:", error);
    return NextResponse.json(
      { error: "Erro interno do servidor. Tente novamente." },
      { status: 500 }
    );
  }
}
