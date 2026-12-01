"use client";

export const dynamic = "force-dynamic";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  MessageCircle,
  MessageSquarePlus,
  Search,
  X,
  Send,
  User,
  Bot,
  Building2,
  HeadphonesIcon,
  Loader2,
  ArrowLeft,
  RotateCcw,
  Trash2,
  RefreshCw,
  ChevronDown,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { format } from "date-fns";
import { toast } from "sonner";

// ============================================================
// Chat unificado do admin: clientes + parceiros
// Mantém o layout original (lista à esquerda + chat à direita)
// e adiciona o filtro por tipo sem usar chips.
// ============================================================

type ChatKind = "cliente" | "parceiro";
type ChatStatus = "bot" | "aguardando_admin" | "com_admin" | "encerrado";
type StatusFilter = "ativas" | "pendentes" | "encerradas";
type KindFilter = "todos" | ChatKind;
type MessageSender = "user" | "partner" | "bot" | "admin";

interface UnifiedSession {
  id: string;
  kind: ChatKind;
  name: string;
  subtitle: string | null;
  status: ChatStatus;
  updated_at: string;
  admin_id?: string | null;
  unread?: number;
}

interface UnifiedMessage {
  id: string;
  sender: MessageSender;
  content: string;
  created_at: string;
  admin_id?: string | null;
}

interface RawClientSession {
  id: string;
  user_id: string;
  admin_id?: string | null;
  status: ChatStatus;
  created_at: string;
  updated_at: string;
  profiles?: { full_name: string | null; phone: string | null } | null;
}

interface RawPartnerSession {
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

interface AdminContact {
  id: string;
  kind: ChatKind;
  name: string;
  phone: string | null;
  email: string | null;
}

const STATUS_STYLE: Record<ChatStatus, string> = {
  bot: "bg-white/10 text-white/50",
  aguardando_admin: "bg-[#E30613]/20 text-[#E30613] animate-pulse",
  com_admin: "bg-[#C9A84C]/20 text-[#C9A84C]",
  encerrado: "bg-white/5 text-white/30",
};

const STATUS_LABEL: Record<ChatStatus, string> = {
  bot: "Bot",
  aguardando_admin: "Aguardando",
  com_admin: "Em atendimento",
  encerrado: "Encerrado",
};

const KIND_LABEL: Record<ChatKind, string> = {
  cliente: "Cliente",
  parceiro: "Parceiro",
};

export default function AdminChatPage() {
  const { user } = useAuth();
  const [sessions, setSessions] = useState<UnifiedSession[]>([]);
  const [selectedSession, setSelectedSession] = useState<UnifiedSession | null>(null);
  const [messages, setMessages] = useState<UnifiedMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>("ativas");
  const [kindFilter, setKindFilter] = useState<KindFilter>("todos");
  const [adminNames, setAdminNames] = useState<Record<string, string>>({});
  const [adminName, setAdminName] = useState<string>("Administrador");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Busca nome do admin logado (apenas primeiro nome)
  useEffect(() => {
    if (user?.user_metadata?.full_name) {
      setAdminName(user.user_metadata.full_name.split(" ")[0]);
    } else if (user?.email) {
      setAdminName(user.email.split("@")[0]);
    }
  }, [user]);

  // ---------- Modal "Nova conversa" ----------
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatKind, setNewChatKind] = useState<ChatKind>("cliente");
  const [newChatQuery, setNewChatQuery] = useState("");
  const [contacts, setContacts] = useState<AdminContact[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [selectedContact, setSelectedContact] = useState<AdminContact | null>(null);
  const [newChatContent, setNewChatContent] = useState("");
  const [starting, setStarting] = useState(false);

  const waitingCount = sessions.filter((s) => s.status === "aguardando_admin").length;
  const clientCount = sessions.filter((s) => s.kind === "cliente").length;
  const partnerCount = sessions.filter((s) => s.kind === "parceiro").length;

  // Verifica se admin já enviou mensagem na sessão ativa
  const adminJaFalou = selectedSession
    ? messages.some((m) => m.sender === "admin")
    : false;

  // ---------- Carrega as sessões (clientes + parceiros) ----------
  const fetchSessions = useCallback(async (): Promise<UnifiedSession[]> => {
    try {
      const twentyFourHoursAgo = new Date(
        Date.now() - 24 * 60 * 60 * 1000
      ).toISOString();

      const [clientesRes, parceirosRes] = await Promise.allSettled([
        supabase
          .from("chat_sessions")
          .select(
            `
            id,
            user_id,
            admin_id,
            status,
            created_at,
            updated_at,
            profiles:user_id (full_name, phone)
          `
          )
          .or(
            `status.neq.encerrado,and(status.eq.encerrado,updated_at.gte.${twentyFourHoursAgo})`
          ),
        supabase.rpc("get_partner_chat_sessions"),
      ]);

      const unified: UnifiedSession[] = [];

      if (clientesRes.status === "fulfilled") {
        const { data, error } = clientesRes.value;
        if (!error && data) {
          const lista = data as unknown as RawClientSession[];
          for (const s of lista) {
            unified.push({
              id: s.id,
              kind: "cliente",
              name: s.profiles?.full_name || "Cliente",
              subtitle: s.profiles?.phone || null,
              status: s.status,
              updated_at: s.updated_at,
              admin_id: s.admin_id,
            });
          }
        }
      }

      if (parceirosRes.status === "fulfilled") {
        const { data, error } = parceirosRes.value;
        if (!error && data) {
          const lista = data as unknown as RawPartnerSession[];
          for (const s of lista) {
            unified.push({
              id: s.id,
              kind: "parceiro",
              name: s.partner_name || "Parceiro",
              subtitle: s.subject || s.last_message || null,
              status: s.status,
              updated_at: s.updated_at,
              unread: Number(s.unread_for_admin ?? 0),
            });
          }
        }
      }

      // Aguardando atendimento primeiro, depois por recência
      unified.sort((a, b) => {
        const prio = (s: UnifiedSession) =>
          s.status === "aguardando_admin"
            ? 0
            : s.status === "com_admin"
            ? 1
            : 2;
        const diff = prio(a) - prio(b);
        if (diff !== 0) return diff;
        return String(b.updated_at).localeCompare(String(a.updated_at));
      });

      setSessions(unified);
      return unified;
    } catch {
      // silencia falhas de rede — a lista simply permanece
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  const filteredSessions = sessions.filter((s) => {
    if (kindFilter !== "todos" && s.kind !== kindFilter) return false;
    if (filter === "ativas")
      return s.status === "aguardando_admin" || s.status === "com_admin";
    if (filter === "pendentes") return s.status === "aguardando_admin";
    if (filter === "encerradas") return s.status === "encerrado";
    return true;
  });

  // ---------- Carrega as mensagens da sessão selecionada ----------
  const loadMessages = useCallback(
    async (sessionId: string, kind: ChatKind) => {
      try {
        if (kind === "cliente") {
          const { data, error } = await supabase
            .from("chat_messages")
            .select("*")
            .eq("session_id", sessionId)
            .order("created_at", { ascending: true });

        if (error) throw error;

        const lista = (data || []) as unknown as UnifiedMessage[];
        setMessages(lista);

        const adminIds = Array.from(
          new Set(
            lista
              .filter((m) => m.admin_id)
              .map((m) => m.admin_id as string)
          )
        );

        if (adminIds.length > 0) {
          const { data: profiles } = await supabase
            .from("profiles")
            .select("id, full_name")
            .in("id", adminIds);
          if (profiles) {
            const names: Record<string, string> = {};
            profiles.forEach((p) => {
              names[p.id] = p.full_name;
            });
            setAdminNames((prev) => ({ ...prev, ...names }));
          }
        }

        await supabase
          .from("chat_messages")
          .update({ read_by_admin: true })
          .eq("session_id", sessionId)
          .eq("read_by_admin", false);
      } else {
        const { data, error } = await supabase.rpc("get_partner_chat_messages", {
          p_session_id: sessionId,
        });

        if (error) throw error;

        const lista = (data || []) as unknown as UnifiedMessage[];
        setMessages(lista);

        await supabase.rpc("mark_partner_chat_read", {
          p_session_id: sessionId,
          p_reader: "admin",
        });
      }
    } catch {
      toast.error("Não foi possível carregar as mensagens");
    }
  },
  []
  );

  // ---------- Lista: carrega + realtime ----------
  useEffect(() => {
    fetchSessions();

    const channel = supabase
      .channel("admin-chat-sessions")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "chat_sessions" },
        () => {
          fetchSessions();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "partner_chat_sessions" },
        () => {
          fetchSessions();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchSessions]);

  // ---------- Mensagens: carrega ao abrir + realtime ----------
  useEffect(() => {
    if (!selectedSession) {
      setMessages([]);
      return;
    }
    loadMessages(selectedSession.id, selectedSession.kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSession?.id, loadMessages]);

  useEffect(() => {
    if (!selectedSession) return;

    const sessionId = selectedSession.id;
    const sessionKind = selectedSession.kind;

    const channel = supabase
      .channel(`admin-chat-messages:${sessionId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "chat_messages",
          filter: `session_id=eq.${sessionId}`,
        },
        (payload) => {
          const nova = payload.new as unknown as UnifiedMessage;
          setMessages((prev) =>
            prev.some((m) => m.id === nova.id) ? prev : [...prev, nova]
          );

          if (nova.sender !== "admin") {
            supabase
              .from("chat_messages")
              .update({ read_by_admin: true })
              .eq("id", nova.id);
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "partner_chat_messages",
          filter: `session_id=eq.${sessionId}`,
        },
        (payload) => {
          const nova = payload.new as unknown as UnifiedMessage;
          setMessages((prev) =>
            prev.some((m) => m.id === nova.id) ? prev : [...prev, nova]
          );
          fetchSessions();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "chat_sessions",
          filter: `id=eq.${sessionId}`,
        },
        (payload) => {
          const updated = payload.new as unknown as { status: ChatStatus };
          setSelectedSession((prev) =>
            prev ? { ...prev, status: updated.status } : null
          );
          fetchSessions();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "partner_chat_sessions",
          filter: `id=eq.${sessionId}`,
        },
        (payload) => {
          const updated = payload.new as unknown as { status: ChatStatus };
          setSelectedSession((prev) =>
            prev ? { ...prev, status: updated.status } : null
          );
          // Fallback: recarrega as mensagens caso o Realtime da tabela de
          // mensagens ainda não esteja habilitado no Supabase.
          if (sessionKind === "parceiro") {
            loadMessages(sessionId, sessionKind);
          }
          fetchSessions();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSession?.id, fetchSessions, loadMessages]);

  // ---------- Scroll sempre no fim ----------
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "end",
    });
  }, [messages]);

  // ---------- Abre / assume a conversa ----------
  const handleSelectSession = async (session: UnifiedSession) => {
    setInput("");

    if (session.kind === "cliente") {
      if (session.status === "aguardando_admin") {
        if (session.admin_id && session.admin_id !== user?.id) {
          toast.error("Esta sessão já está sendo atendida por outro atendente.");
          return;
        }

        const { error } = await supabase.from("chat_messages").insert([
          {
            session_id: session.id,
            sender: "admin",
            admin_id: user?.id,
            content:
              `Olá! Sou ${adminName} da AR Consertos. Em que posso ajudar com seu agendamento/serviço hoje? 😊`,
          },
        ]);
        if (error) {
          toast.error("Não foi possível assumir a conversa");
          return;
        }

        await supabase
          .from("chat_sessions")
          .update({ status: "com_admin", admin_id: user?.id })
          .eq("id", session.id);

        setSelectedSession({
          ...session,
          status: "com_admin",
          admin_id: user?.id,
        });
        fetchSessions();
        return;
      }

      setSelectedSession(session);
      return;
    }

    // Parceiro: ao abrir uma conversa pendente, o admin assume o atendimento
    if (session.status === "aguardando_admin") {
      const { error } = await supabase.rpc("admin_set_partner_chat_status", {
        p_session_id: session.id,
        p_status: "com_admin",
      });
      if (!error) {
        setSelectedSession({ ...session, status: "com_admin" });
        fetchSessions();
        return;
      }
    }

    setSelectedSession(session);
  };

  // ---------- Envia mensagem ----------
  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = input.trim();
    if (!content || !selectedSession || sending) return;

    setInput("");
    setSending(true);

    const otimista: UnifiedMessage = {
      id: `tmp-${Date.now()}`,
      sender: "admin",
      content,
      created_at: new Date().toISOString(),
      admin_id: user?.id,
    };
    setMessages((prev) => [...prev, otimista]);

    try {
      if (selectedSession.kind === "cliente") {
        const { error } = await supabase.from("chat_messages").insert([
          {
            session_id: selectedSession.id,
            sender: "admin",
            admin_id: user?.id,
            content,
          },
        ]);
        if (error) throw error;
      } else {
        const { error } = await supabase.rpc("send_partner_chat_message", {
          p_session_id: selectedSession.id,
          p_sender: "admin",
          p_content: content,
        });
        if (error) throw error;
      }

      setSelectedSession((prev) =>
        prev ? { ...prev, status: "com_admin" } : prev
      );
      fetchSessions();
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== otimista.id));
      setInput(content);
      toast.error("Não foi possível enviar a mensagem");
    } finally {
      setSending(false);
    }
  };

  // ---------- Encerrar atendimento ----------
  const handleEndSession = async () => {
    if (!selectedSession) return;

    const farewell =
      "Atendimento encerrado. Obrigado pelo contato com a AR Consertos!";

    try {
      if (selectedSession.kind === "cliente") {
        const { error } = await supabase.from("chat_messages").insert([
          {
            session_id: selectedSession.id,
            sender: "admin",
            admin_id: user?.id,
            content: farewell,
          },
        ]);
        if (error) throw error;

        const { error: updateError } = await supabase
          .from("chat_sessions")
          .update({ status: "encerrado" })
          .eq("id", selectedSession.id);
        if (updateError) throw updateError;
      } else {
        // A mensagem de despedida precisa vir ANTES do encerramento,
        // pois o envio do admin devolve a sessão para "com_admin".
        const { error: msgError } = await supabase.rpc(
          "send_partner_chat_message",
          {
            p_session_id: selectedSession.id,
            p_sender: "admin",
            p_content: farewell,
          }
        );
        if (msgError) throw msgError;

        const { error } = await supabase.rpc("admin_set_partner_chat_status", {
          p_session_id: selectedSession.id,
          p_status: "encerrado",
        });
        if (error) throw error;
      }

      setSelectedSession((prev) =>
        prev ? { ...prev, status: "encerrado" } : prev
      );
      toast.success("Atendimento encerrado");
      fetchSessions();
    } catch {
      toast.error("Não foi possível encerrar o atendimento");
    }
  };

  // ---------- Devolve a conversa do parceiro para a IA ----------
  const handleReturnToBot = async () => {
    if (!selectedSession || selectedSession.kind !== "parceiro") return;

    const { error } = await supabase.rpc("admin_set_partner_chat_status", {
      p_session_id: selectedSession.id,
      p_status: "bot",
    });

    if (error) {
      toast.error("Não foi possível devolver a conversa para a IA");
      return;
    }

    setSelectedSession((prev) =>
      prev ? { ...prev, status: "bot" } : prev
    );
    toast.success("Conversa devolvida para a IA");
    fetchSessions();
  };

  // ---------- Exclui a conversa do parceiro ----------
  const handleDelete = async () => {
    if (!selectedSession || selectedSession.kind !== "parceiro") return;
    if (!confirm("Excluir esta conversa permanentemente?")) return;

    try {
      const res = await fetch(`/api/partner/chat/sessions/${selectedSession.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Falha ao excluir");

      toast.success("Conversa excluída");
      setSelectedSession(null);
      setMessages([]);
      fetchSessions();
    } catch {
      toast.error("Não foi possível excluir a conversa");
    }
  };

  // ---------- Modal: nova conversa com um cadastrado ----------
  const openNewChat = () => {
    setNewChatOpen(true);
    setNewChatQuery("");
    setSelectedContact(null);
    setNewChatContent("");
  };

  const switchNewChatKind = (kind: ChatKind) => {
    if (kind === newChatKind) return;
    setNewChatKind(kind);
    setSelectedContact(null);
  };

  // Busca de contatos (debounce de 300 ms)
  useEffect(() => {
    if (!newChatOpen) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setContactsLoading(true);
      try {
        const res = await fetch(
          `/api/admin/chat/contacts?kind=${newChatKind}&q=${encodeURIComponent(
            newChatQuery
          )}`,
          { signal: controller.signal }
        );
        if (!res.ok) throw new Error("falha");
        const data = await res.json();
        if (!controller.signal.aborted) {
          setContacts((data.contacts ?? []) as AdminContact[]);
        }
      } catch {
        if (!controller.signal.aborted) setContacts([]);
      } finally {
        if (!controller.signal.aborted) setContactsLoading(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [newChatOpen, newChatKind, newChatQuery]);

  const handleStartConversation = async () => {
    if (!selectedContact || !newChatContent.trim() || starting) return;

    setStarting(true);
    try {
      const res = await fetch("/api/admin/chat/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: selectedContact.kind,
          target_id: selectedContact.id,
          content: newChatContent.trim(),
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || "Não foi possível iniciar a conversa");
      }

      toast.success("Conversa iniciada");

      const lista = await fetchSessions();
      const criada = lista.find((s) => s.id === data?.session_id);
      if (criada) setSelectedSession(criada);

      setNewChatOpen(false);
      setSelectedContact(null);
      setNewChatContent("");
      setNewChatQuery("");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Não foi possível iniciar a conversa"
      );
    } finally {
      setStarting(false);
    }
  };

  const getStatusBadge = (status: ChatStatus) => (
    <span
      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
        STATUS_STYLE[status] || ""
      }`}
    >
      {STATUS_LABEL[status] || status}
    </span>
  );

  const inputDisabled =
    sending ||
    (selectedSession?.kind === "cliente"
      ? selectedSession.status !== "com_admin"
      : selectedSession?.status === "encerrado");

  return (
    <div className="flex h-[calc(100vh-8rem)] min-h-[400px] gap-4">
      {/* ============ LISTA DE CONVERSAS ============ */}
      <div
        className={`${
          selectedSession ? "hidden md:flex" : "flex"
        } w-full flex-col overflow-hidden rounded-xl border border-white/[0.06] bg-[#0f0f0f] md:w-80`}
      >
        {/* Header */}
        <div className="border-b border-white/[0.06] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-montserrat text-lg font-bold text-white">
              Conversas
            </h2>
            <div className="flex items-center gap-2">
              <button
                onClick={openNewChat}
                className="flex items-center gap-1.5 rounded-lg bg-[#C9A84C]/15 px-2.5 py-1.5 text-xs font-medium text-[#C9A84C] transition-colors hover:bg-[#C9A84C]/25"
                title="Iniciar conversa com um cadastrado"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                Nova
              </button>
              <button
                onClick={() => fetchSessions()}
                className="rounded-lg p-1.5 text-white/40 transition-colors hover:bg-white/[0.06] hover:text-white/80"
                aria-label="Atualizar conversas"
                title="Atualizar"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
              {waitingCount > 0 && (
                <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-[#E30613] px-1.5 text-xs font-bold text-white animate-pulse">
                  {waitingCount}
                </span>
              )}
            </div>
          </div>
          <p className="mt-1 text-xs text-white/40">
            {kindFilter === "parceiro"
              ? `${partnerCount} parceiro${partnerCount === 1 ? "" : "s"} aguardando`
              : kindFilter === "cliente"
              ? `${clientCount} cliente${clientCount === 1 ? "" : "s"} aguardando`
              : `${clientCount} cliente${clientCount === 1 ? "" : "s"} · ${partnerCount} parceiro${partnerCount === 1 ? "" : "s"}`}
          </p>
        </div>

        {/* Filtros (selects — sem chips) */}
        <div className="grid grid-cols-2 gap-2 border-b border-white/[0.06] p-3">
          <div className="relative">
            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as KindFilter)}
              className="w-full appearance-none rounded-lg border border-white/[0.06] bg-white/[0.03] px-3 py-2 pr-7 text-xs text-white/70 outline-none transition-colors hover:border-white/15 focus:border-[#C9A84C]/50"
              aria-label="Filtrar por tipo"
            >
              <option value="todos" className="bg-[#0f0f0f]">
                Todos os tipos
              </option>
              <option value="cliente" className="bg-[#0f0f0f]">
                Clientes
              </option>
              <option value="parceiro" className="bg-[#0f0f0f]">
                Parceiros
              </option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
          </div>

          <div className="relative">
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as StatusFilter)}
              className="w-full appearance-none rounded-lg border border-white/[0.06] bg-white/[0.03] px-3 py-2 pr-7 text-xs text-white/70 outline-none transition-colors hover:border-white/15 focus:border-[#C9A84C]/50"
              aria-label="Filtrar por situação"
            >
              <option value="ativas" className="bg-[#0f0f0f]">
                Ativas
              </option>
              <option value="pendentes" className="bg-[#0f0f0f]">
                Pendentes
              </option>
              <option value="encerradas" className="bg-[#0f0f0f]">
                Encerradas
              </option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
          </div>
        </div>

        {/* Sessões */}
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-white/50" />
            </div>
          ) : filteredSessions.length === 0 ? (
            <div className="p-6 text-center text-sm text-white/50">
              {filter === "ativas" && "Nenhuma conversa ativa"}
              {filter === "pendentes" && "Nenhuma conversa pendente"}
              {filter === "encerradas" && "Nenhuma conversa encerrada"}
            </div>
          ) : (
            filteredSessions.map((session) => (
              <button
                key={`${session.kind}-${session.id}`}
                onClick={() => handleSelectSession(session)}
                className={`flex w-full items-center gap-3 border-b border-white/[0.04] p-4 text-left transition-colors hover:bg-white/[0.02] ${
                  selectedSession?.id === session.id ? "bg-white/[0.04]" : ""
                }`}
              >
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                    session.status === "aguardando_admin"
                      ? "bg-[#E30613]/20 animate-pulse"
                      : session.kind === "parceiro"
                      ? "bg-[#C9A84C]/15"
                      : "bg-white/[0.04]"
                  }`}
                >
                  {session.kind === "parceiro" ? (
                    <Building2
                      className={`h-5 w-5 ${
                        session.kind === "parceiro"
                          ? "text-[#C9A84C]"
                          : "text-white/70"
                      }`}
                    />
                  ) : (
                    <User className="h-5 w-5 text-white/70" />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-medium text-white">
                      {session.name}
                    </p>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {session.unread ? (
                        <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[#E30613] px-1 text-[9px] font-bold text-white">
                          {session.unread}
                        </span>
                      ) : null}
                      {getStatusBadge(session.status)}
                    </div>
                  </div>

                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-white/40">
                    <span className="font-semibold uppercase tracking-wide text-[#C9A84C]/70">
                      {KIND_LABEL[session.kind]}
                    </span>
                    {session.subtitle && (
                      <>
                        <span className="text-white/20">·</span>
                        <span className="truncate">{session.subtitle}</span>
                      </>
                    )}
                  </div>

                  <p className="mt-0.5 text-[10px] text-white/30">
                    {format(new Date(session.updated_at), "dd/MM HH:mm")}
                  </p>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* ============ CONVERSA ============ */}
      <div
        className={`${
          selectedSession ? "flex" : "hidden md:flex"
        } flex-1 flex-col overflow-hidden rounded-xl border border-white/[0.06] bg-[#0f0f0f]`}
      >
        {selectedSession ? (
          <>
            {/* Header da conversa */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] p-4">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  onClick={() => setSelectedSession(null)}
                  className="rounded-lg p-1.5 hover:bg-white/[0.06] md:hidden"
                  aria-label="Voltar para a lista"
                >
                  <ArrowLeft className="h-5 w-5 text-white/70" />
                </button>

                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/[0.04]">
                  {selectedSession.kind === "parceiro" ? (
                    <Building2 className="h-5 w-5 text-[#C9A84C]" />
                  ) : (
                    <User className="h-5 w-5 text-white/70" />
                  )}
                </div>

                <div className="min-w-0">
                  <p className="truncate font-medium text-white">
                    {selectedSession.name}
                  </p>
                  <p className="truncate text-xs text-white/50">
                    <span className="font-semibold uppercase tracking-wide text-[#C9A84C]/70">
                      {KIND_LABEL[selectedSession.kind]}
                    </span>
                    {selectedSession.subtitle
                      ? ` · ${selectedSession.subtitle}`
                      : ""}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {getStatusBadge(selectedSession.status)}

                {selectedSession.kind === "parceiro" &&
                  selectedSession.status !== "bot" && (
                    <button
                      onClick={handleReturnToBot}
                      title="Devolver para a IA"
                      aria-label="Devolver para a IA"
                      className="rounded-lg border border-white/10 bg-white/[0.04] p-2 text-white/60 transition-colors hover:bg-white/[0.08] hover:text-white"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  )}

                {selectedSession.kind === "parceiro" &&
                  selectedSession.status !== "encerrado" && (
                    <>
                      <button
                        onClick={handleEndSession}
                        className="rounded-lg bg-[#E30613]/20 px-3 py-1.5 text-sm text-[#E30613] transition-colors hover:bg-[#E30613]/30"
                      >
                        Encerrar
                      </button>
                      <button
                        onClick={handleDelete}
                        title="Excluir conversa"
                        aria-label="Excluir conversa"
                        className="rounded-lg border border-[#E30613]/30 bg-[#E30613]/10 p-2 text-[#E30613] transition-colors hover:bg-[#E30613]/20"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}

                {selectedSession.kind === "cliente" &&
                  selectedSession.status === "com_admin" && (
                    <button
                      onClick={handleEndSession}
                      className="rounded-lg bg-[#E30613]/20 px-3 py-1.5 text-sm text-[#E30613] transition-colors hover:bg-[#E30613]/30"
                    >
                      Encerrar Atendimento
                    </button>
                  )}
              </div>
            </div>

            {/* Mensagens */}
            <div
              className="chat-scroll flex-1 overflow-y-auto p-4 pb-2"
              style={{ scrollbarWidth: "thin", scrollbarColor: "#333 #111" }}
            >
              {messages.length === 0 ? (
                <div className="flex h-full items-center justify-center text-sm text-white/40">
                  Nenhuma mensagem nesta conversa.
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`mb-3 flex ${
                      msg.sender === "admin" ? "justify-end" : "justify-start"
                    }`}
                  >
                    <div
                      className={`max-w-[75%] rounded-2xl px-3 py-2 ${
                        msg.sender === "admin"
                          ? "rounded-bl-sm bg-[#C9A84C]/20 text-white"
                          : msg.sender === "bot"
                          ? "rounded-bl-sm bg-[#8B5CF6]/10 text-[#8B5CF6]"
                          : msg.sender === "partner"
                          ? "rounded-br-sm border border-[#C9A84C]/25 bg-[#C9A84C]/[0.08] text-white"
                          : "rounded-br-sm bg-white/[0.06] text-white"
                      }`}
                    >
                      {msg.sender === "bot" && (
                        <div className="mb-1 flex items-center gap-1 text-xs font-medium">
                          <Bot className="h-3 w-3" />
                          Assistente IA
                        </div>
                      )}

                      {msg.sender === "admin" && (
                        <div className="mb-1 flex items-center gap-1 text-xs font-medium text-[#C9A84C]">
                          <HeadphonesIcon className="h-3 w-3" />
                          {msg.admin_id
                            ? adminNames[msg.admin_id] || "Atendente"
                            : "Atendente"}
                        </div>
                      )}

                      {msg.sender === "user" && (
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-white/40">
                          Cliente
                        </div>
                      )}

                      {msg.sender === "partner" && (
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#C9A84C]/80">
                          Parceiro
                        </div>
                      )}

                      <p className="whitespace-pre-wrap text-sm">
                        {msg.content}
                      </p>
                      <p className="mt-1 text-[10px] opacity-50">
                        {format(new Date(msg.created_at), "HH:mm")}
                      </p>
                    </div>
                  </div>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Input */}
            <form
              onSubmit={handleSend}
              className="flex items-center gap-2 border-t border-white/[0.06] p-3"
            >
              {!adminJaFalou && selectedSession?.status !== "encerrado" && !inputDisabled && (
                <button
                  type="button"
                  onClick={() => {
                    const isParceiro = selectedSession.kind === "parceiro";
                    const msg = isParceiro
                      ? `Olá, sou ${adminName}, administrador! 😊 Como posso ajudar com sua ficha/OS hoje?`
                      : `Olá! Sou ${adminName} da AR Consertos. Em que posso ajudar com seu agendamento/serviço hoje? 😊`;
                    setInput(msg);
                  }}
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-2.5 py-1 text-[10px] font-medium text-[#C9A84C] transition-colors hover:bg-[#C9A84C]/20"
                  aria-label="Inserir mensagem inicial padrão"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  Mensagem inicial
                </button>
              )}
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  selectedSession.kind === "parceiro"
                    ? "Responder ao parceiro..."
                    : "Digite sua resposta..."
                }
                className="flex-1 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50 disabled:opacity-50"
                disabled={inputDisabled}
                maxLength={4000}
              />
              <button
                type="submit"
                disabled={!input.trim() || inputDisabled}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#C9A84C] text-black transition-colors hover:bg-[#C9A84C]/80 disabled:opacity-50"
                aria-label="Enviar"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <MessageCircle className="h-12 w-12 text-white/20" />
            <div>
              <p className="text-lg font-medium text-white">
                Selecione uma conversa
              </p>
              <p className="mt-1 text-sm text-white/50">
                {waitingCount > 0
                  ? `${waitingCount} conversa(s) aguardando atendimento`
                  : "Nenhuma conversa pendente"}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* ============ MODAL: NOVA CONVERSA ============ */}
      {newChatOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setNewChatOpen(false)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0f0f0f] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] p-4">
              <div>
                <h3 className="font-montserrat text-base font-bold text-white">
                  Nova conversa
                </h3>
                <p className="mt-0.5 text-xs text-white/40">
                  Escolha um cadastro e envie a primeira mensagem
                </p>
              </div>
              <button
                onClick={() => setNewChatOpen(false)}
                className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tipo de destinatário */}
            <div className="grid grid-cols-2 gap-2 border-b border-white/[0.06] p-3">
              {([
                { key: "cliente" as const, label: "Cliente" },
                { key: "parceiro" as const, label: "Parceiro" },
              ]).map((t) => (
                <button
                  key={t.key}
                  onClick={() => switchNewChatKind(t.key)}
                  className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    newChatKind === t.key
                      ? "bg-[#C9A84C]/20 text-[#C9A84C]"
                      : "bg-white/[0.03] text-white/50 hover:bg-white/[0.06] hover:text-white/80"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Busca */}
            <div className="relative p-3 pb-0">
              <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
              <input
                value={newChatQuery}
                onChange={(e) => setNewChatQuery(e.target.value)}
                placeholder="Buscar por nome, telefone ou e-mail..."
                className="w-full rounded-lg border border-white/[0.06] bg-white/[0.03] py-2 pl-9 pr-3 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
              />
            </div>

            {/* Contatos */}
            <div className="min-h-[120px] flex-1 overflow-y-auto p-3">
              {contactsLoading ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-white/40" />
                </div>
              ) : contacts.length === 0 ? (
                <p className="py-8 text-center text-sm text-white/40">
                  Nenhum{" "}
                  {newChatKind === "cliente" ? "cliente" : "parceiro"} encontrado
                </p>
              ) : (
                <ul className="space-y-1">
                  {contacts.map((c) => (
                    <li key={`${c.kind}-${c.id}`}>
                      <button
                        onClick={() => setSelectedContact(c)}
                        className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                          selectedContact?.id === c.id
                            ? "border-[#C9A84C]/40 bg-[#C9A84C]/10"
                            : "border-transparent hover:bg-white/[0.04]"
                        }`}
                      >
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/[0.05]">
                          {c.kind === "parceiro" ? (
                            <Building2 className="h-4 w-4 text-[#C9A84C]" />
                          ) : (
                            <User className="h-4 w-4 text-white/70" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-white">
                            {c.name}
                          </p>
                          <p className="truncate text-xs text-white/40">
                            {c.phone || c.email || "Sem contato"}
                          </p>
                        </div>
                        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-white/30">
                          {KIND_LABEL[c.kind]}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Mensagem inicial */}
            <div className="border-t border-white/[0.06] p-3">
              {selectedContact ? (
                <>
                  <p className="mb-2 text-xs text-white/50">
                    Enviando para{" "}
                    <span className="font-medium text-white">
                      {selectedContact.name}
                    </span>
                  </p>
                  <div className="flex items-center gap-2 mb-1">
                    <button
                      type="button"
                      onClick={() => {
                        const isParceiro = selectedContact.kind === "parceiro";
                        const msg = isParceiro
                          ? `Olá, sou ${adminName}, administrador! 😊 Como posso ajudar com sua ficha/OS hoje?`
                          : `Olá! Sou ${adminName} da AR Consertos. Em que posso ajudar com seu agendamento/serviço hoje? 😊`;
                        setNewChatContent(msg);
                      }}
                      className="flex items-center gap-1.5 rounded-lg border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-2.5 py-1.5 text-[10px] font-medium text-[#C9A84C] transition-colors hover:bg-[#C9A84C]/20"
                      aria-label="Inserir mensagem inicial padrão"
                    >
                      <MessageSquarePlus className="h-3 w-3" />
                      Mensagem inicial
                    </button>
                  </div>
                  <textarea
                    value={newChatContent}
                    onChange={(e) => setNewChatContent(e.target.value)}
                    rows={3}
                    maxLength={4000}
                    placeholder="Escreva a primeira mensagem..."
                    className="w-full resize-none rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                  />
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      onClick={() => setNewChatOpen(false)}
                      className="rounded-lg border border-white/10 px-3 py-2 text-xs text-white/60 transition-colors hover:bg-white/[0.04]"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={handleStartConversation}
                      disabled={!newChatContent.trim() || starting}
                      className="flex items-center gap-2 rounded-lg bg-[#C9A84C] px-4 py-2 text-xs font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
                    >
                      {starting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      Iniciar conversa
                    </button>
                  </div>
                </>
              ) : (
                <p className="py-2 text-center text-xs text-white/40">
                  Selecione um contato para escrever a mensagem
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}



