"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  Bot,
  Headset,
  Loader2,
  MessageCircle,
  MessageSquarePlus,
  RefreshCw,
  Send,
  Trash2,
  UserRound,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

// ============================================================
// Chat do Parceiro — IA + Suporte Humano
// Componente isolado: o layout do painel já é fornecido por
// app/parceiro/layout.tsx (Guardrail G6 — não duplicar layout)
// ============================================================

export type ChatStatus = "bot" | "aguardando_admin" | "com_admin" | "encerrado";

export interface PartnerChatSession {
  id: string;
  partner_id: string;
  partner_name: string;
  status: ChatStatus;
  subject: string | null;
  last_message: string | null;
  last_message_at: string | null;
  unread_for_partner: number;
  unread_for_admin: number;
  created_at: string;
  updated_at: string;
}

interface ChatMessage {
  id: string;
  sender: "partner" | "bot" | "admin";
  content: string;
  read_by_admin: boolean;
  read_by_partner: boolean;
  created_at: string;
}

const STATUS_LABEL: Record<ChatStatus, string> = {
  bot: "Assistente IA",
  aguardando_admin: "Aguardando administrador",
  com_admin: "Atendimento humano",
  encerrado: "Encerrado",
};

const STATUS_STYLE: Record<ChatStatus, string> = {
  bot: "bg-[#C9A84C]/10 text-[#C9A84C] border-[#C9A84C]/30",
  aguardando_admin: "bg-amber-500/10 text-amber-400 border-amber-500/30",
  com_admin: "bg-emerald-500/10 text-emerald-400 border-emerald-500/30",
  encerrado: "bg-white/5 text-white/50 border-white/10",
};

export default function PartnerChat() {
  const [sessions, setSessions] = useState<PartnerChatSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [isBotTyping, setIsBotTyping] = useState(false);
  const [showSessions, setShowSessions] = useState(false);
  const [creatingSession, setCreatingSession] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const activeSession = sessions.find((s) => s.id === activeId) ?? null;

  // ---------- Scroll automático ----------
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  // ---------- Carrega sessões ----------
  const loadSessions = useCallback(async () => {
    try {
      const res = await fetch("/api/partner/chat/sessions");
      if (!res.ok) return;
      const data = await res.json();
      const list: PartnerChatSession[] = data.sessions ?? [];
      setSessions(list);

      // NÃO seleciona sessão automaticamente — o usuário escolhe clicando
      // activeId permanece null até o usuário abrir uma conversa
    } catch {
      console.error("Erro ao carregar sessões");
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  // ---------- Carrega mensagens da sessão ativa ----------
  const loadMessages = useCallback(async (sessionId: string) => {
    setLoadingMessages(true);
    try {
      const res = await fetch("/api/partner/chat/messages?session_id=" + sessionId);
      if (!res.ok) {
        toast.error("Não foi possível carregar a conversa");
        return;
      }
      const data = await res.json();
      setMessages(data.messages ?? []);

      // Marca como lida
      await fetch("/api/partner/chat/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, reader: "partner" }),
      }).catch(() => undefined);
    } catch {
      toast.error("Erro ao carregar mensagens");
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    loadMessages(activeId);
  }, [activeId, loadMessages]);

  // ---------- Realtime: mensagens novas do admin ----------
  useEffect(() => {
    if (!activeId) return;

    const channel = supabase
      .channel(`partner-chat-${activeId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "partner_chat_messages",
          filter: `session_id=eq.${activeId}`,
        },
        (payload) => {
          const nova = payload.new as ChatMessage;
          setMessages((prev) => {
            // Deduplicação por ID (normal) + por conteúdo para bot (segurança)
            const jaExistePorId = prev.some((m) => m.id === nova.id);
            const jaExistePorConteudo =
              nova.sender === "bot" &&
              prev.some(
                (m) =>
                  m.sender === "bot" &&
                  m.content === nova.content &&
                  // Mesmo conteúdo + criado no mesmo segundo = provável duplicata
                  Math.abs(new Date(m.created_at).getTime() - new Date(nova.created_at).getTime()) <
                    2000
              );
            return jaExistePorId || jaExistePorConteudo ? prev : [...prev, nova];
          });
          loadSessions();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeId, loadSessions]);

  // ---------- Realtime: sessões novas/alteradas ----------
  // Ex.: o admin inicia uma conversa com o parceiro -> a lista atualiza
  // sem precisar recarregar a página.
  useEffect(() => {
    const channel = supabase
      .channel("partner-chat-sessions")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "partner_chat_sessions",
        },
        () => {
          loadSessions();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [loadSessions]);

  // ---------- Envia mensagem ----------
  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const texto = input.trim();
    if (!texto || sending) return;

    setSending(true);
    setIsBotTyping(true);
    setInput("");

    // NÃO adiciona mensagem otimista do parceiro — o Realtime já traz ao salvar no banco
    // (evita duplicação: ID temporário vs UUID real)

    try {
      const res = await fetch("/api/partner/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: texto, session_id: activeId }),
      });

      const data = await res.json();

      if (!res.ok) {
        setInput(texto);
        setIsBotTyping(false);

        if (data.code === "AI_LIMIT_EXCEEDED") {
          toast.error(data.error ?? "Limite de IA atingido");
        } else {
          toast.error(data.error ?? "Não foi possível enviar a mensagem");
        }
        return;
      }

      // Atualiza a sessão ativa com o id retornado pelo backend (nova sessão)
      if (data.session_id && data.session_id !== activeId) {
        setActiveId(data.session_id);
      }

      // NÃO adiciona otimista do bot — o Realtime já traz ao salvar no banco
      // O indicador "digitando" já dá o feedback visual enquanto aguarda

      // Só atualiza sessões (unread, status) — NÃO recarrega mensagens
      await loadSessions();
    } catch {
      setInput(texto);
      setIsBotTyping(false);
      toast.error("Falha de conexão. Tente novamente.");
    } finally {
      setSending(false);
      setIsBotTyping(false);
      inputRef.current?.focus();
    }
  };

  // ---------- Cria nova sessão ----------
  const handleCreateSession = async () => {
    if (creatingSession) return;

    setCreatingSession(true);
    try {
      const res = await fetch("/api/partner/chat/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject: "Nova conversa" }),
      });

      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error ?? "Não foi possível iniciar a conversa");
        return;
      }

      const sessionId = data.session?.id ?? data.id;
      if (sessionId) {
        await loadSessions();
        setActiveId(sessionId);
        setMessages([]);
        toast.success("Nova conversa iniciada");
      }
    } catch {
      toast.error("Falha ao criar sessão");
    } finally {
      setCreatingSession(false);
    }
  };

  // ---------- Escala para suporte humano ----------
  const handleEscalate = async () => {
    if (!activeId || escalating) return;

    setEscalating(true);
    try {
      const res = await fetch("/api/partner/chat/escalate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: activeId }),
      });

      const data = await res.json();

      if (!res.ok) {
        toast.error(data.error ?? "Não foi possível chamar o administrador");
        return;
      }

      toast.success("Administrador avisado! Ele responderá em breve.");
      await loadSessions();
    } catch {
      toast.error("Falha ao solicitar atendimento");
    } finally {
      setEscalating(false);
    }
  };

  // ---------- Render ----------
  const podeEscalar =
    activeSession?.status === "bot" || activeSession?.status === "aguardando_admin";

  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col gap-4 lg:flex-row">
      {/* ---------- Sidebar de sessões ---------- */}
      <aside
        className={cn(
          "flex w-full shrink-0 flex-col overflow-hidden border border-white/10 bg-[#111] lg:w-80",
          showSessions ? "flex" : "hidden lg:flex"
        )}
      >
        <div className="flex items-center justify-between border-b border-white/10 p-4">
          <h2 className="font-bebas text-lg tracking-wide text-white">
            Conversas
          </h2>
          <div className="flex items-center gap-1">
            <button
              onClick={handleCreateSession}
              disabled={creatingSession}
              className="flex items-center gap-1.5 rounded-lg bg-[#C9A84C]/10 px-2.5 py-1.5 text-xs font-medium text-[#C9A84C] transition-colors hover:bg-[#C9A84C]/20 disabled:opacity-50"
              aria-label="Iniciar nova conversa"
            >
              {creatingSession ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <MessageSquarePlus className="h-3.5 w-3.5" />
              )}
              Nova
            </button>
            <button
              onClick={async () => {
                await loadSessions();
                toast.success("Lista atualizada");
              }}
              className="rounded-lg p-2 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
              aria-label="Atualizar conversas"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {loadingSessions ? (
            <div className="flex justify-center p-8">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="p-6 text-center text-sm text-white/40">
              Nenhuma conversa ainda. Envie uma mensagem para começar.
            </p>
          ) : (
            <ul className="space-y-1">
              {sessions.map((s) => (
                <li key={s.id}>
                  <button
                    onClick={() => {
                      setActiveId(s.id);
                      setShowSessions(false);
                    }}
                    className={cn(
                      "w-full rounded-xl px-3 py-3 text-left transition-colors",
                      s.id === activeId
                        ? "bg-[#C9A84C]/10 text-white"
                        : "text-white/60 hover:bg-white/[0.04] hover:text-white"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">
                        {s.subject || "Suporte ao parceiro"}
                      </span>
                      {s.unread_for_partner > 0 && (
                        <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E30613] px-1 text-[9px] font-bold text-white">
                          {s.unread_for_partner}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-xs text-white/40">
                      {s.last_message || "Sem mensagens"}
                    </p>
                    <span
                      className={cn(
                        "mt-2 inline-block rounded-full border px-2 py-0.5 text-[10px]",
                        STATUS_STYLE[s.status]
                      )}
                    >
                      {STATUS_LABEL[s.status]}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* ---------- Área da conversa ---------- */}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#111]">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowSessions((v) => !v)}
              className="rounded-lg bg-white/[0.04] p-2 text-white/70 lg:hidden"
              aria-label="Ver conversas"
            >
              <MessageCircle className="h-4 w-4" />
            </button>
            <div>
              <h1 className="font-bebas text-lg tracking-wide text-white">
                {activeSession?.subject && activeSession.subject !== "Conversa iniciada pela administração"
                  ? activeSession.subject
                  : "Suporte ao parceiro"}
              </h1>
              {activeSession && (
                <span
                  className={cn(
                    "mt-0.5 inline-block rounded-full border px-2 py-0.5 text-[10px]",
                    STATUS_STYLE[activeSession.status]
                  )}
                >
                  {STATUS_LABEL[activeSession.status]}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {podeEscalar && (
              <button
                onClick={handleEscalate}
                disabled={escalating || activeSession?.status === "aguardando_admin"}
                className="flex items-center gap-2 rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-3 py-1.5 text-xs font-medium text-[#C9A84C] transition-colors hover:bg-[#C9A84C]/20 disabled:opacity-50"
              >
                {escalating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Headset className="h-3.5 w-3.5" />
                )}
                {activeSession?.status === "aguardando_admin"
                  ? "Aguardando admin"
                  : "Falar com Admin"}
              </button>
            )}

            {activeSession && activeSession.status !== "encerrado" && (
              <button
                onClick={async () => {
                  if (!confirm("Excluir esta conversa permanentemente?")) return;
                  try {
                    const res = await fetch(`/api/partner/chat/sessions/${activeId}`, {
                      method: "DELETE",
                    });
                    if (!res.ok) throw new Error("Falha ao excluir");
                    toast.success("Conversa excluída");
                    setActiveId(null);
                    setMessages([]);
                    await loadSessions();
                  } catch {
                    toast.error("Falha ao excluir");
                  }
                }}
                className="flex items-center gap-1.5 rounded-lg border border-[#E30613]/40 bg-[#E30613]/10 px-3 py-1.5 text-xs text-[#E30613] transition-colors hover:bg-[#E30613]/20"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir
              </button>
            )}
          </div>
        </header>

        {/* Mensagens */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {loadingMessages ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            </div>
          ) : messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <Bot className="h-10 w-10 text-[#C9A84C]/40" />
              <p className="text-sm text-white/50">
                Envie sua dúvida sobre conserto ou instalação. A IA responde na hora.
              </p>
              <p className="text-xs text-white/30">
                Precisa de um atendente? Use o botão "Falar com Admin".
              </p>
              {activeId && !activeSession && (
                <button
                  onClick={handleCreateSession}
                  disabled={creatingSession}
                  className="mt-4 rounded-lg bg-[#C9A84C]/10 text-[#C9A84C] border border-[#C9A84C]/30 px-4 py-2 text-sm font-medium transition-colors hover:bg-[#C9A84C]/20"
                >
                  {creatingSession ? "Criando..." : "Iniciar nova conversa"}
                </button>
              )}
            </div>
          ) : (
            messages.map((m) => {
              const ehParceiro = m.sender === "partner";
              const ehAdmin = m.sender === "admin";
              const hora = format(new Date(m.created_at), "HH:mm", { locale: ptBR });
              return (
                <div
                  key={m.id}
                  className={cn("flex gap-2", ehParceiro ? "justify-end" : "justify-start")}
                >
                  {!ehParceiro && (
                    <div
                      className={cn(
                        "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                        ehAdmin
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-[#C9A84C]/15 text-[#C9A84C]"
                      )}
                    >
                      {ehAdmin ? (
                        <UserRound className="h-3.5 w-3.5" />
                      ) : (
                        <Bot className="h-3.5 w-3.5" />
                      )}
                    </div>
                  )}
                  <div
                    className={cn(
                      "max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                      ehParceiro
                        ? "bg-[#C9A84C] text-black"
                        : ehAdmin
                          ? "border border-emerald-500/20 bg-emerald-500/[0.07] text-white"
                          : "bg-white/[0.06] text-white/90"
                    )}
                  >
                    {!ehParceiro && (
                      <p
                        className={cn(
                          "mb-1 text-[10px] font-semibold uppercase tracking-wide",
                          ehAdmin ? "text-emerald-400" : "text-[#C9A84C]"
                        )}
                      >
                        {ehAdmin ? "Atendente" : "Assistente IA"}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap">{m.content}</p>
                    <p className="mt-1 text-[10px] text-white/50 text-right">{hora}</p>
                  </div>
                </div>
              );
            })
          )}
          {isBotTyping && (
            <div className="flex gap-2 justify-start">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#C9A84C]/15 text-[#C9A84C]">
                <Bot className="h-3.5 w-3.5" />
              </div>
              <div className="max-w-[80%] rounded-2xl bg-white/[0.06] px-4 py-2.5 text-sm leading-relaxed">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#C9A84C]">
                  Assistente IA
                </p>
                <div className="flex items-center gap-1 text-white/60">
                  <span className="relative h-1.5 w-1.5 rounded-full bg-white/40 animate-bounce" style={{ animationDelay: "0ms" }} />
                  <span className="relative h-1.5 w-1.5 rounded-full bg-white/40 animate-bounce" style={{ animationDelay: "150ms" }} />
                  <span className="relative h-1.5 w-1.5 rounded-full bg-white/40 animate-bounce" style={{ animationDelay: "300ms" }} />
                </div>
              </div>
            </div>
          )}
          <div ref={scrollRef} />
        </div>

        {/* Input */}
        <form
          onSubmit={handleSend}
          className="flex items-center gap-2 border-t border-white/10 p-3"
        >
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              activeSession?.status === "com_admin"
                ? "Digite sua resposta para o administrador..."
                : activeSession?.status === "aguardando_admin"
                  ? "Aguardando um administrador responder..."
                  : "Pergunte sobre conserto, instalação, painel, planos ou faturamento..."
            }
            disabled={sending || activeSession?.status === "encerrado"}
            maxLength={4000}
            className="flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-white placeholder-white/30 outline-none transition-colors focus:border-[#C9A84C]/50 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={sending || !input.trim() || activeSession?.status === "encerrado"}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C9A84C] text-black transition-opacity hover:opacity-90 disabled:opacity-30"
            aria-label="Enviar mensagem"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </form>
      </section>
    </div>
  );
}