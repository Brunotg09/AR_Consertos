"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
  Bot,
  Loader2,
  MessageCircle,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Trash2,
  UserRound,
  XCircle,
  Clock,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

// ============================================================
// Painel admin do chat de PARCEIROS
// Ações disponíveis: responder, devolver para IA, encerrar.
// Toda a autorização é validada no banco (public.is_admin()),
// via RPCs SECURITY DEFINER — Guardrail G8.
// ============================================================

type ChatStatus = "bot" | "aguardando_admin" | "com_admin" | "encerrado";

interface AdminSession {
  id: string;
  partner_id: string;
  partner_name: string;
  status: ChatStatus;
  subject: string | null;
  last_message: string | null;
  last_message_at: string | null;
  unread_for_admin: number;
  updated_at: string;
}

interface AdminMessage {
  id: string;
  sender: "partner" | "bot" | "admin";
  content: string;
  created_at: string;
}

const STATUS_LABEL: Record<ChatStatus, string> = {
  bot: "Com IA",
  aguardando_admin: "Aguardando atendimento",
  com_admin: "Em atendimento",
  encerrado: "Encerrado",
};

const STATUS_STYLE: Record<ChatStatus, string> = {
  bot: "bg-[#C9A84C]/10 text-[#C9A84C] border-[#C9A84C]/30",
  aguardando_admin: "bg-amber-500/10 text-amber-400 border-amber-500/30",
  com_admin: "bg-emerald-500/10 text-emerald-400 border-emerald-500/30",
  encerrado: "bg-white/5 text-white/50 border-white/10",
};

export default function PartnerChatAdmin() {
  const [sessions, setSessions] = useState<AdminSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AdminMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [showList, setShowList] = useState(false);
  const [adminName, setAdminName] = useState<string>("Administrador");

  // Busca nome do admin logado (apenas primeiro nome)
  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user?.user_metadata?.full_name) {
        setAdminName(user.user_metadata.full_name.split(" ")[0]);
      } else if (user?.email) {
        setAdminName(user.email.split("@")[0]);
      }
    });
  }, []);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const activeSession = sessions.find((s) => s.id === activeId) ?? null;

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  // ---------- Carrega sessões ----------
  const loadSessions = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc("get_partner_chat_sessions");
      if (error) throw error;

      const list: AdminSession[] = (data ?? []).map(
        (s: Record<string, unknown>) => ({
          id: s.id as string,
          partner_id: s.partner_id as string,
          partner_name: (s.partner_name as string) ?? "Parceiro",
          status: (s.status as ChatStatus) ?? "bot",
          subject: (s.subject as string) ?? null,
          last_message: (s.last_message as string) ?? null,
          last_message_at: (s.last_message_at as string) ?? null,
          unread_for_admin: Number(s.unread_for_admin ?? 0),
          updated_at: s.update_at as string,
        })
      );

      // Aguardando atendimento primeiro
      list.sort((a, b) => {
        const prio = (s: AdminSession) =>
          s.status === "aguardando_admin" ? 0 : s.status === "com_admin" ? 1 : 2;
        const diff = prio(a) - prio(b);
        if (diff !== 0) return diff;
        return String(b.updated_at).localeCompare(String(a.updated_at));
      });

      setSessions(list);
      setActiveId((current) => {
        if (current && list.some((s) => s.id === current)) return current;
        const waiting = list.find((s) => s.status === "aguardando_admin");
        return waiting?.id ?? list[0]?.id ?? null;
      });
    } catch {
      console.error("Erro ao carregar sessões de parceiro");
      toast.error("Não foi possível carregar as conversas de parceiros");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  // ---------- Carrega mensagens ----------
  const loadMessages = useCallback(async (sessionId: string) => {
    setLoadingMessages(true);
    try {
      const { data, error } = await supabase.rpc("get_partner_chat_messages", {
        p_session_id: sessionId,
      });
      if (error) throw error;

      setMessages(
        (data ?? []).map((m: Record<string, unknown>) => ({
          id: m.id as string,
          sender: m.sender as AdminMessage["sender"],
          content: (m.content as string) ?? "",
          created_at: m.created_at as string,
        }))
      );

      await supabase.rpc("mark_partner_chat_read", {
        p_session_id: sessionId,
        p_reader: "admin",
      });
    } catch {
      toast.error("Não foi possível carregar as mensagens");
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

  // ---------- Realtime ----------
  useEffect(() => {
    if (!activeId) return;

    const channel = supabase
      .channel(`admin-partner-chat-${activeId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "partner_chat_messages",
          filter: `session_id=eq.${activeId}`,
        },
        (payload) => {
          const nova = payload.new as AdminMessage;
          setMessages((prev) =>
            prev.some((m) => m.id === nova.id) ? prev : [...prev, nova]
          );
          loadSessions();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeId, loadSessions]);

  // ---------- Envia resposta como admin ----------
  const handleReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const texto = input.trim();
    if (!texto || !activeId || sending) return;

    setSending(true);
    setInput("");

    const otimista: AdminMessage = {
      id: `tmp-${Date.now()}`,
      sender: "admin",
      content: texto,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, otimista]);

    try {
      const { error } = await supabase.rpc("send_partner_chat_message", {
        p_session_id: activeId,
        p_sender: "admin",
        p_content: texto,
      });

      if (error) {
        setMessages((prev) => prev.filter((m) => m.id !== otimista.id));
        setInput(texto);
        toast.error("Não foi possível enviar a resposta");
        return;
      }

      await loadSessions();
      await loadMessages(activeId);
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== otimista.id));
      setInput(texto);
      toast.error("Falha ao enviar mensagem");
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  // ---------- Altera status ----------
  const handleStatus = async (
    status: ChatStatus,
    mensagem: string
  ): Promise<void> => {
    if (!activeId) return;

    const { error } = await supabase.rpc("admin_set_partner_chat_status", {
      p_session_id: activeId,
      p_status: status,
    });

    if (error) {
      toast.error("Não foi possível alterar o status");
      return;
    }

    toast.success(mensagem);
    await loadSessions();
  };

  // Verifica se admin já enviou alguma mensagem nesta sessão
  const adminJaFalou = messages.some((m) => m.sender === "admin");

  // ---------- Render ----------
  return (
    <div className="flex h-[calc(100vh-8rem)] flex-col gap-4 lg:flex-row">
      {/* Lista de sessões */}
      <aside
        className={cn(
          "flex w-full shrink-0 flex-col overflow-hidden border border-white/10 bg-[#111] lg:w-96",
          showList ? "flex" : "hidden lg:flex"
        )}
      >
        <div className="border-b border-white/10 p-4">
          <h2 className="font-bebas text-lg tracking-wide text-white">
            Chat de Parceiros
          </h2>
          <p className="mt-1 text-xs text-white/40">
            {sessions.filter((s) => s.status === "aguardando_admin").length} Parceiro(s)
            aguardando atendimento
          </p>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {loading ? (
            <div className="flex justify-center p-8">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            </div>
          ) : sessions.length === 0 ? (
            <p className="p-6 text-center text-sm text-white/40">
              Nenhuma conversa com parceiros.
            </p>
          ) : (
            <ul className="space-y-1">
              {sessions.map((s) => (
                <li key={s.id}>
                  <button
                    onClick={() => {
                      setActiveId(s.id);
                      setShowList(false);
                    }}
                    className={cn(
                      "w-full rounded-xl px-3 py-3 text-left transition-colors",
                      s.id === activeId
                        ? "bg-[#E30613]/10 text-white"
                        : "text-white/60 hover:bg-white/[0.04] hover:text-white"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">
                        {s.partner_name}
                      </span>
                      {s.unread_for_admin > 0 && (
                        <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E30613] px-1 text-[9px] font-bold text-white">
                          {s.unread_for_admin}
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

      {/* Conversa */}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#111]">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowList((v) => !v)}
              className="rounded-lg bg-white/[0.04] p-2 text-white/70 lg:hidden"
              aria-label="Ver conversas"
            >
              <MessageCircle className="h-4 w-4" />
            </button>
            {activeSession && (
              <div>
                <h1 className="font-bebas text-lg tracking-wide text-white">
                  {activeSession.partner_name}
                </h1>
                <span
                  className={cn(
                    "mt-0.5 inline-block rounded-full border px-2 py-0.5 text-[10px]",
                    STATUS_STYLE[activeSession.status]
                  )}
                >
                  {STATUS_LABEL[activeSession.status]}
                </span>
              </div>
            )}
          </div>

          {activeSession && (
            <div className="flex items-center gap-2">
              <button
                onClick={() =>
                  handleStatus("bot", "Conversa devolvida para a IA")
                }
                disabled={activeSession.status === "bot"}
                className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-30"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Devolver para IA
              </button>
              <button
                onClick={() => handleStatus("encerrado", "Conversa encerrada")}
                disabled={activeSession.status === "encerrado"}
                className="flex items-center gap-1.5 rounded-lg border border-[#E30613]/40 bg-[#E30613]/10 px-3 py-1.5 text-xs text-[#E30613] transition-colors hover:bg-[#E30613]/20 disabled:opacity-30"
              >
                <XCircle className="h-3.5 w-3.5" />
                Encerrar
              </button>
              {activeSession.status !== "encerrado" && (
                <button
                  onClick={async () => {
                    if (!confirm("Excluir esta conversa permanentemente?")) return;
                    try {
                      const res = await fetch(`/api/partner/chat/sessions/${activeId}`, {
                        method: "DELETE",
                      });
                      if (!res.ok) throw new Error("Falha ao excluir");
                      toast.success("Conversa excluída");
                      await loadSessions();
                      setActiveId(null);
                      setMessages([]);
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
          )}
        </header>

        {/* Mensagens */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {loadingMessages ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
            </div>
          ) : messages.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-white/40">
              Nenhuma mensagem nesta conversa.
            </div>
          ) : (
            messages.map((m) => {
              const ehAdmin = m.sender === "admin";
              const ehParceiro = m.sender === "partner";
              const hora = format(new Date(m.created_at), "HH:mm", { locale: ptBR });
              return (
                <div
                  key={m.id}
                  className={cn(
                    "flex gap-2",
                    ehAdmin ? "justify-end" : "justify-start"
                  )}
                >
                  {!ehAdmin && (
                    <div
                      className={cn(
                        "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                        ehParceiro
                          ? "bg-[#C9A84C]/15 text-[#C9A84C]"
                          : "bg-white/10 text-white/60"
                      )}
                    >
                      {ehParceiro ? (
                        <UserRound className="h-3.5 w-3.5" />
                      ) : (
                        <Bot className="h-3.5 w-3.5" />
                      )}
                    </div>
                  )}
                  <div
                    className={cn(
                      "max-w-[80%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                      ehAdmin
                        ? "bg-[#E30613] text-white"
                        : ehParceiro
                          ? "border border-[#C9A84C]/20 bg-[#C9A84C]/[0.07] text-white"
                          : "bg-white/[0.06] text-white/80"
                    )}
                  >
                    {!ehAdmin && (
                      <p
                        className={cn(
                          "mb-1 text-[10px] font-semibold uppercase tracking-wide",
                          ehParceiro ? "text-[#C9A84C]" : "text-white/40"
                        )}
                      >
                        {ehParceiro ? "Parceiro" : "IA"}
                      </p>
                    )}
                    {ehAdmin && (
                      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-white/70">
                        {adminName} · Atendente
                      </p>
                    )}
                    <p className="whitespace-pre-wrap">{m.content}</p>
                    <p className="mt-1 text-[10px] text-white/30 text-right">{hora}</p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={scrollRef} />
        </div>

        {/* Input */}
        <form
          onSubmit={handleReply}
          className="flex items-center gap-2 border-t border-white/10 p-3"
        >
          {!adminJaFalou && activeSession?.status !== "encerrado" && (
            <button
              type="button"
              onClick={() => {
                const assunto = activeSession?.subject && activeSession.subject !== "Conversa iniciada pela administração"
                  ? activeSession.subject
                  : "sua ficha/OS";
                setInput(`Olá, sou ${adminName}, administrador! 😊 Como posso ajudar com ${assunto} hoje?`);
                inputRef.current?.focus();
              }}
              className="flex h-10 items-center gap-2 rounded-xl border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-3 py-1.5 text-xs font-medium text-[#C9A84C] transition-colors hover:bg-[#C9A84C]/20"
              aria-label="Inserir mensagem inicial padrão"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Mensagem inicial
            </button>
          )}
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Responder ao parceiro..."
            disabled={sending || activeSession?.status === "encerrado"}
            maxLength={4000}
            className="flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-white placeholder-white/30 outline-none transition-colors focus:border-[#E30613]/50 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={sending || !input.trim() || activeSession?.status === "encerrado"}
            className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E30613] text-white transition-opacity hover:opacity-90 disabled:opacity-30"
            aria-label="Enviar resposta"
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