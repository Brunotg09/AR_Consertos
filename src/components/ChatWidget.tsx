"use client";

import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/lib/supabase";
import { Bot, HeadphonesIcon, Loader2, MessageCircle, Send, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";

interface Message {
  id?: string;
  sender: "user" | "bot" | "admin";
  admin_id?: string | null;
  content: string;
  created_at?: string;
}

interface ChatSession {
  id: string;
  status: "bot" | "aguardando_admin" | "com_admin" | "encerrado";
}

const QUICK_FAQS = [
  { question: "Qual o prazo de garantia?", answer: "Todos os nossos serviços têm garantia de 90 dias, conforme o certificado emitido na conclusão do reparo." },
  { question: "Como agendar um serviço?", answer: "Para agendar, navegue pelo nosso catálogo de serviços, escolha o que precisa, adicione ao carrinho e finalize o checkout. Você também pode ligar para (79) 99944-6596." },
  { question: "Quais formas de pagamento?", answer: "Aceitamos Dinheiro, PIX e Cartão (débito ou crédito)." },
];

const HUMAN_KEYWORDS = [
  "falar com humano", "falar com atendente", "atendente humano",
  "quero um humano", "pessoa real", "suporte humano", "atendimento humano",
  "humano", "atendente", "pessoa",
  "suporte urgente", "ajuda urgente", "atendimento urgente", "suporte rapido",
  "preciso de ajuda", "preciso de suporte", "preciso de atendimento",
  "atenção urgente", "urgente", "com urgencia", "rapido",
  "falar com alguem", "falar com someone", "quero atendimento",
  "nao quero bot", "nao quero robô", "quero falar com uma pessoa",
  "suporte tecnico", "assistencia tecnica", "abrir chamado",
  "quero ajuda", "me ajude", "me da suporte"
];

const FAQ_RESPONSES = [
  {
    keywords: ["garantia", "prazo de garantia", "quanto tempo de garantia", "garantia do serviço", "tem garantia"],
    answer: "Todos os nossos serviços têm garantia de 90 dias, conforme o certificado emitido na conclusão do reparo."
  },
  {
    keywords: ["pagamento", "formas de pagamento", "como pago", "aceita pix", "aceita cartão", "aceita dinheiro", "paga com", "meio de pagamento"],
    answer: "Aceitamos Dinheiro, PIX e Cartão (débito ou crédito)."
  },
  {
    keywords: ["agendar", "agendamento", "como agendar", "marcar serviço", "quero agendar", "agendar visita"],
    answer: "Para agendar, navegue pelo nosso catálogo de serviços, escolha o que precisa, adicione ao carrinho e finalize o checkout. Você também pode ligar para (79) 99944-6596."
  },
  {
    keywords: ["telefone", "contato", "ligar", "número", "whatsapp", "falar com vocês", "como falar"],
    answer: "Nosso telefone é (79) 99944-6596. Também estamos no Instagram @A.RCONSERTOS."
  },
  {
    keywords: ["endereço", "localização", "onde fica", "local", "bairro", "rua"],
    answer: "Estamos localizados em Itabaiana/SE. Para mais detalhes de localização, entre em contato pelo telefone (79) 99944-6596."
  },
  {
    keywords: ["horário", "funcionamento", "hora", "aberto", "abre", "fecha", "dias"],
    answer: "Funcionamos de segunda a sábado. Para horários específicos, ligue para (79) 99944-6596."
  },
  {
    keywords: ["orçamento", "quanto custa", "preço", "valor", "quanto é", "cotação", "custa quanto"],
    answer: "Para solicitar um orçamento, adicione o serviço desejado ao carrinho e finalize o checkout, ou entre em contato pelo telefone (79) 99944-6596."
  },
  {
    keywords: ["prazo", "quanto tempo", "demora", "quando fica pronto", "tempo de reparo"],
    answer: "O prazo varia conforme o serviço e a complexidade do reparo. Para informações mais precisas, entre em contato pelo telefone (79) 99944-6596."
  },
  {
    keywords: ["linha branca", "geladeira", "máquina de lavar", "microondas", "fogão", "cooktop", "congelador", "lava louça", "secadora"],
    answer: "Trabalhamos com conserto de toda linha branca: geladeira, máquina de lavar, microondas, fogão, cooktop e mais. Navegue pelo nosso catálogo de serviços para ver todas as opções."
  },
  {
    keywords: ["ar condicionado", "ar ", "inverter", "climatização", "higienização de ar", "ar frio", "ar quente", "split"],
    answer: "Somos especialistas em ar-condicionado, incluindo inverter. Oferecemos instalação, manutenção, limpeza e higienização. Confira nossos serviços no catálogo."
  },
  {
    keywords: ["inversor solar", "energia solar", "inversor", "fonte chaveada", "no-break"],
    answer: "Também trabalhamos com eletrônica avançada: inversores solares, fontes chaveadas e inversores de energia. Entre em contato para mais informações."
  },
  {
    keywords: ["higienização", "limpeza", "limpar", "higienizar", "lavagem"],
    answer: "Realizamos higienização de máquinas de lavar e ar-condicionado. É um serviço importante para manter o funcionamento correto e a qualidade do ar. Agende pelo catálogo ou ligue para (79) 99944-6596."
  },
  {
    keywords: ["desde quando", "antigo", "experiência", "história", "tempo de mercado"],
    answer: "A AR Consertos funciona desde 2017, com experiência em eletrodomésticos convencionais e eletrônica inverter avançada."
  },
  {
    keywords: ["obrigado", "valeu", "agradeço", "brigado"],
    answer: "De nada! Fico à disposição. Se precisar de mais alguma informação, é só chamar!"
  },
  {
    keywords: ["oi", "olá", "bom dia", "boa tarde", "boa noite", "hello", "hi", "e aí"],
    answer: "Olá! Sou a assistente virtual da AR Consertos. Em que posso te ajudar? Posso te ajudar com informações sobre nossos serviços, garantia, formas de pagamento ou agendamento."
  },
  {
    keywords: ["quem é você", "o que você faz", "quem é a ar", "o que é a ar"],
    answer: "Sou a assistente virtual da AR Consertos, uma oficina especializada em conserto de eletrodomésticos e eletrônica avançada em Itabaiana/SE, funcionando desde 2017."
  },
  {
    keywords: ["sair", "tchau", "adeus", "até mais", "falou"],
    answer: "Até mais! Ficamos à disposição. Ligue para (79) 99944-6596 se precisar de ajuda."
  },
];

const normalizeText = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w\s]/g, "");

const findLocalResponse = (message: string): string | null => {
  const normalized = normalizeText(message);
  const words = normalized.split(/\s+/);

  for (const faq of FAQ_RESPONSES) {
    const match = faq.keywords.some((kw) => {
      const normalizedKw = normalizeText(kw);
      const kwParts = normalizedKw.split(/\s+/);

      if (kwParts.length === 1) {
        return words.includes(kwParts[0]);
      }

      return normalized.includes(normalizedKw);
    });
    if (match) return faq.answer;
  }
  return null;
};

const detectHumanRequest = (message: string) => {
  const normalized = normalizeText(message);
  const words = normalized.split(/\s+/);

  return HUMAN_KEYWORDS.some(keyword => {
    const normalizedKw = normalizeText(keyword);
    const kwParts = normalizedKw.split(/\s+/);

    if (kwParts.length === 1) {
      return words.includes(kwParts[0]);
    }

    return normalized.includes(normalizedKw);
  });
};

const MAX_GEMINI_PER_DAY = 5;
const MAX_BOT_PER_DAY = 15;
const STORAGE_KEY = "baa2cj2kmcbah2ytsc";

const getDailyCounts = () => {
  const today = new Date().toDateString();
  const empty = { date: today, gemini: 0, bot: 0 };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return empty;
    const data = JSON.parse(raw);
    if (data.date !== today) return empty;
    return data;
  } catch {
    return empty;
  }
};

const incrementGeminiCount = () => {
  const data = getDailyCounts();
  const updated = { ...data, gemini: data.gemini + 1 };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
};

const incrementBotCount = () => {
  const data = getDailyCounts();
  const updated = { ...data, bot: data.bot + 1 };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  return updated;
};

const canCallGemini = () => getDailyCounts().gemini < MAX_GEMINI_PER_DAY;
const canUseBot = () => getDailyCounts().bot < MAX_BOT_PER_DAY;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function ChatWidget() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [showAdminRequest, setShowAdminRequest] = useState(false);
  const [waitingAdmin, setWaitingAdmin] = useState(false);
  const [showAdminButton, setShowAdminButton] = useState(false);
  const [adminName, setAdminName] = useState<string>("Atendente");
  const sessionLoadingRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const { settings } = useSeasonalTheme();
  const primary = settings?.primary_color || "#C9A84C";
  const accent = settings?.accent_color || "#E30613";
  const textColor = "var(--brand-text-color)";
  const mutedColor = "rgba(var(--brand-text-color-rgb), 0.7)";

  /* Converte #RRGGBB -> "r,g,b" para rgba() */
  function hexToRgb(hex: string) {
    const h = hex.replace("#", "");
    const bigint = parseInt(h, 16);
    return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255].join(", ");
  }

  // Scroll to bottom on new messages (rola só o container de mensagens,
  // nunca a página — evita mexer no scroll do site por trás do chat)
  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages]);

  /* ===== Mobile: tela cheia + tratamento do teclado virtual ===== */
  const [isMobile, setIsMobile] = useState(false);
  const [chatHeight, setChatHeight] = useState("100dvh");

  // Detecta tela pequena (< 640px)
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setIsMobile(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // Quando o teclado abre, o visual viewport encolhe. Seguimos ele (vv.height)
  // pra janela ocupar só a área visível — assim o input fica SEMPRE acima do
  // teclado (funciona em iOS e Android). Também rolamos pro fim das mensagens.
  useEffect(() => {
    if (!open || !isMobile) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      setChatHeight(`${Math.round(vv.height)}px`);
      requestAnimationFrame(() => {
        const el = messagesRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, [open, isMobile]);

  // Presence tracking: update active_chat_id in profiles for push suppression
  useEffect(() => {
    if (!user || !session?.id) return;

    if (open) {
      supabase.from("profiles").update({ active_chat_id: session.id }).eq("id", user.id).then();
    } else {
      supabase.from("profiles").update({ active_chat_id: null }).eq("id", user.id).then();
    }

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        supabase.from("profiles").update({ active_chat_id: null }).eq("id", user.id).then();
      } else if (open && session?.id) {
        supabase.from("profiles").update({ active_chat_id: session.id }).eq("id", user.id).then();
      }
    };

    window.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("visibilitychange", handleVisibility);
      supabase.from("profiles").update({ active_chat_id: null }).eq("id", user.id).then();
    };
  }, [user, session?.id, open]);

  // Subscribe to realtime updates
  const subscribeToSession = useCallback((sessionId: string) => {
    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
    }

    const channel = supabase
      .channel(`chat:${sessionId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "chat_messages",
          filter: `session_id=eq.${sessionId}`,
        },
        (payload) => {
          const newMessage = payload.new as Message;
          setMessages((prev) => {
            if (prev.some((m) => m.id === newMessage.id)) return prev;
            return [...prev, newMessage];
          });

          // If admin joined, update status and fetch name
          if (newMessage.sender === "admin") {
            setWaitingAdmin(false);
            setSession((prev) => prev ? { ...prev, status: "com_admin" } : null);
            // Fetch admin name
            if (newMessage.admin_id) {
              supabase
                .from("profiles")
                .select("full_name")
                .eq("id", newMessage.admin_id)
                .single()
                .then(({ data }) => {
                  if (data) setAdminName(data.full_name);
                });
            }
          }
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
          const updated = payload.new as ChatSession;
          setSession(updated);

          if (updated.status === "bot") {
            setWaitingAdmin(false);
          }
        }
      )
      .subscribe();

    channelRef.current = channel;
  }, []);

  // Initialize or load session for logged-in users
  const initSession = useCallback(async () => {
    if (!user || sessionLoadingRef.current) return;
    sessionLoadingRef.current = true;

    try {
      // Check for existing active session (not encerrado)
      const { data: existingSession } = await supabase
        .from("chat_sessions")
        .select("id, status")
        .eq("user_id", user.id)
        .neq("status", "encerrado")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingSession) {
        // Keep session open and load messages (don't close "bot" sessions)
        setSession(existingSession as ChatSession);

        const { data: history } = await supabase
          .from("chat_messages")
          .select("id, sender, content, created_at")
          .eq("session_id", existingSession.id)
          .order("created_at", { ascending: true })
          .limit(50);

        if (history && history.length > 0) {
          setMessages(history as Message[]);
        }

        if (existingSession.status === "aguardando_admin") {
          setWaitingAdmin(true);
        }

        subscribeToSession(existingSession.id);
      } else {
        // No active session — check for recent encerrado (within 24h)
        const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { data: recentClosed } = await supabase
          .from("chat_sessions")
          .select("id, status, updated_at")
          .eq("user_id", user.id)
          .eq("status", "encerrado")
          .gte("updated_at", twentyFourHoursAgo)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (recentClosed) {
          const { data: history } = await supabase
            .from("chat_messages")
            .select("id, sender, content, created_at")
            .eq("session_id", recentClosed.id)
            .order("created_at", { ascending: true })
            .limit(50);

          if (history && history.length > 0) {
            setMessages(history as Message[]);
          }

          setSession({ id: recentClosed.id, status: "encerrado" });
        }
        // If nothing found, leave empty — FAQ shows
      }
    } catch (err) {
    } finally {
      sessionLoadingRef.current = false;
    }
  }, [user, subscribeToSession]);

  // Initialize chat when opened (logged-in users)
  useEffect(() => {
    if (open && user && !session && !sessionLoadingRef.current) {
      initSession();
    }
  }, [open, user, session, initSession]);

  // Cleanup realtime subscription
  useEffect(() => {
    return () => {
      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
      }
    };
  }, []);

  // Send message to AI
  const sendToAI = async (userMessage: string) => {
    // Mostra msg do usuário imediatamente
    if (user && session) {
      await supabase.from("chat_messages").insert([
        { session_id: session.id, sender: "user", content: userMessage },
      ]);
    } else {
      setMessages((prev) => [...prev, { sender: "user", content: userMessage }]);
    }

    setLoading(true);

    try {
      // 1. Detecção de humano PRIMEIRO — não chama IA nem FAQ
      if (detectHumanRequest(userMessage)) {
        incrementBotCount();
        await delay(1500);
        const humanMsg = "Entendi que você deseja falar com um atendente humano. Clique no botão abaixo para conectarmos você com nossa equipe.";
        if (user && session) {
          await supabase.from("chat_messages").insert([
            { session_id: session.id, sender: "bot", content: humanMsg },
          ]);
        } else {
          setMessages((prev) => [...prev, { sender: "bot", content: humanMsg }]);
        }
        setShowAdminRequest(true);
        return;
      }

      // 2. Resposta local (FAQ) — não chama IA
      const localResponse = findLocalResponse(userMessage);

      if (localResponse) {
        incrementBotCount();
        await delay(1500);
        if (user && session) {
          await supabase.from("chat_messages").insert([
            { session_id: session.id, sender: "bot", content: localResponse },
          ]);
        } else {
          setMessages((prev) => [...prev, { sender: "bot", content: localResponse }]);
        }
        return;
      }

      // 3. Nenhum match — chama Gemini
      if (!canCallGemini()) {
        await delay(1500);
        const limitMsg = "Você atingiu o limite de consultas à IA por hoje. Para falar com um atendente, ligue para (79) 99944-6596.";
        if (user && session) {
          await supabase.from("chat_messages").insert([
            { session_id: session.id, sender: "bot", content: limitMsg },
          ]);
        } else {
          setMessages((prev) => [...prev, { sender: "bot", content: limitMsg }]);
        }
        return;
      }

      incrementGeminiCount();
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: messages
            .filter((m) => m.sender !== "admin")
            .concat({ sender: "user", content: userMessage })
            .map((m) => ({ role: m.sender === "user" ? "user" : "assistant", content: m.content })),
        }),
      });

      const data = await response.json();

      if (user && session) {
        const { error } = await supabase.from("chat_messages").insert([
          { session_id: session.id, sender: "bot", content: data.content },
        ]);
        if (error) {
          setMessages((prev) => [...prev, { sender: "bot", content: data.content }]);
        }
      } else {
        setMessages((prev) => [...prev, { sender: "bot", content: data.content }]);
      }
    } catch (error) {
      setMessages((prev) => [...prev, { sender: "bot", content: "Desculpe, o serviço de IA está temporariamente indisponível. Entre em contato pelo telefone (79) 99944-6596 ou tente novamente em instantes." }]);
    } finally {
      setLoading(false);
    }
  };

  // Send message directly (when admin is active)
  const sendMessageDirect = async (content: string) => {
    if (session) {
      // Logged in: only insert to Supabase, realtime handles local state
      const { error } = await supabase.from("chat_messages").insert([
        { session_id: session.id, sender: "user", content },
      ]);
      if (error) {
        setMessages((prev) => [...prev, { sender: "user", content }]);
      } else {
        // Disparar push notification aos administradores se não estiverem na sala
        fetch("/api/notifications/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: session.id,
            sender: "user",
            content,
          }),
        }).catch(() => {});
      }
    } else {
      // Anonymous: add locally only
      setMessages((prev) => [...prev, { sender: "user", content }]);
    }
  };

  // Handle FAQ click
  const handleFAQClick = async (faq: (typeof QUICK_FAQS)[0]) => {
    if (user && session) {
      // Logged in: only insert to Supabase, realtime handles local state
      const { error } = await supabase.from("chat_messages").insert([
        { session_id: session.id, sender: "user", content: faq.question },
        { session_id: session.id, sender: "bot", content: faq.answer },
      ]);
      if (error) {
        setMessages((prev) => [
          ...prev,
          { sender: "user", content: faq.question },
          { sender: "bot", content: faq.answer },
        ]);
      }
    } else {
      // Anonymous: add locally only
      setMessages((prev) => [
        ...prev,
        { sender: "user", content: faq.question },
        { sender: "bot", content: faq.answer },
      ]);
    }
  };

  // Request admin
  const requestAdmin = async () => {
    setShowAdminRequest(false);
    setShowAdminButton(false);

    // Anonymous user: show message to login or call
    if (!user) {
      setMessages((prev) => [
        ...prev,
        { sender: "bot", content: "Para falar com um atendente humano, faça login na sua conta ou ligue diretamente para (79) 99944-6596. Estamos à disposição!" },
      ]);
      return;
    }

    // Logged in but no session: create one first
    if (!session) {
      const { data: newSession, error } = await supabase
        .from("chat_sessions")
        .insert([{ user_id: user.id, status: "aguardando_admin" }])
        .select("id, status")
        .single();

      if (error || !newSession) {
        return;
      }

      setSession(newSession as ChatSession);
      subscribeToSession(newSession.id);

      await supabase.from("chat_messages").insert([
        { session_id: newSession.id, sender: "bot", content: "Aguardando um atendente humano... Suas mensagens serão salvas e respondidas quando o atendente entrar." },
      ]);

      fetch("/api/notifications/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: newSession.id,
          sender: "user",
          content: "Cliente solicitou atendimento humano no chat",
        }),
      }).catch(() => {});

      setWaitingAdmin(true);
      return;
    }

    // Session exists: update to aguardando_admin
    setWaitingAdmin(true);

    await supabase
      .from("chat_sessions")
      .update({ status: "aguardando_admin" })
      .eq("id", session.id);

    await supabase.from("chat_messages").insert([
      { session_id: session.id, sender: "bot", content: "Aguardando um atendente humano... Suas mensagens serão salvas e respondidas quando o atendente entrar." },
    ]);

    fetch("/api/notifications/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: session.id,
        sender: "user",
        content: "Cliente solicitou atendimento humano no chat",
      }),
    }).catch(() => {});

    setSession((prev) => prev ? { ...prev, status: "aguardando_admin" } : null);
  };

  // Reset chat — start new conversation
  const resetChat = async () => {
    if (!user) return;

    setMessages([]);
    setWaitingAdmin(false);
    setShowAdminRequest(false);
    setShowAdminButton(false);

    // Create new session directly
    const { data: newSession, error } = await supabase
      .from("chat_sessions")
      .insert([{ user_id: user.id, status: "bot" }])
      .select("id, status")
      .single();

    if (!error && newSession) {
      setSession(newSession as ChatSession);
      subscribeToSession(newSession.id);
    }
  };

  // Handle submit
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;

    if (!canUseBot() && !canCallGemini()) {
      setMessages((prev) => [
        ...prev,
        { sender: "bot", content: "Você atingiu o limite de mensagens diárias. Deseja falar com um atendente humano?" },
      ]);
      setShowAdminRequest(true);
      return;
    }

    const msg = input.trim();
    setInput("");

    // If admin is active or waiting, send directly to Supabase
    if (session && (session.status === "com_admin" || session.status === "aguardando_admin")) {
      await sendMessageDirect(msg);
      if (session.status === "aguardando_admin") {
        setMessages((prev) => [...prev, { sender: "bot", content: "Sua mensagem foi salva. O atendente verá assim que entrar." }]);
      }
    } else {
      await sendToAI(msg);
    }
  };

  const canUseAdmin = user && session && session.status !== "encerrado";

  return (
    <>
      {/* Floating button */}
      <button
        onClick={() => setOpen(!open)}
        className="fixed bottom-12 right-4 z-50 flex h-14 w-14 items-center justify-center rounded-full shadow-lg transition-all duration-300 hover:scale-110"
        style={{
          background: `linear-gradient(135deg, ${accent} 0%, color-mix(in srgb, ${accent} 70%, black) 100%)`,
          boxShadow: `0 4px 20px rgba(${hexToRgb(accent)},0.4)`,
        }}
        aria-label="Abrir chat"
      >
        {open ? (
          <X className="h-6 w-6 text-white" />
        ) : (
          <MessageCircle className="h-6 w-6 text-white" />
        )}
      </button>

      {/* Chat window */}
      {open && (
        <div
          className={
            isMobile
              ? "fixed inset-x-0 top-0 z-50 flex flex-col overflow-hidden shadow-2xl"
              : "fixed bottom-24 right-4 z-50 flex h-[32rem] w-96 flex-col overflow-hidden rounded-2xl border border-white/[0.06] shadow-2xl sm:right-6"
          }
          style={{
            backgroundColor: "var(--site-card-bg)",
            color: "var(--site-card-text)",
            backdropFilter: "blur(20px)",
            ...(isMobile ? { height: chatHeight } : {}),
          }}
        >
          {/* Header */}
          <div
            className="flex items-center justify-between gap-2 border-b border-white/[0.06] p-4"
            style={{
              background: `linear-gradient(135deg, ${accent} 0%, color-mix(in srgb, ${accent} 70%, black) 100%)`,
              paddingTop: isMobile ? "calc(1rem + env(safe-area-inset-top))" : undefined,
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Bot className="h-5 w-5 shrink-0" style={{ color: textColor }} />
              <span className="truncate font-montserrat text-sm font-bold" style={{ color: textColor }}>AR Consertos</span>
              {session && (
                <span className="shrink-0 text-xs capitalize" style={{ color: mutedColor }}>
                  · {session.status === "com_admin" ? "Atendente" : "Assistente"}
                </span>
              )}
            </div>
            <button
              onClick={() => setOpen(false)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-black/20"
              style={{ color: textColor }}
              aria-label="Fechar chat"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Messages */}
          <div
            ref={messagesRef}
            className="chat-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-3"
            style={{
              scrollbarWidth: "thin",
              scrollbarColor: "rgba(var(--brand-text-color-rgb,255,255,255),0.15) transparent",
              WebkitOverflowScrolling: "touch",
            }}
          >
            {messages.length === 0 && (
              <div className="space-y-2">
                <p className="text-center text-xs" style={{ color: mutedColor }}>Perguntas frequentes:</p>
                {QUICK_FAQS.map((faq, i) => (
                  <button
                    key={i}
                    onClick={() => handleFAQClick(faq)}
                    className="block w-full rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-left text-sm transition-colors hover:bg-white/[0.06]"
                    style={{ color: textColor }}
                  >
                    {faq.question}
                  </button>
                ))}
              </div>
            )}

            {messages.map((msg, i) => (
              <div
                key={msg.id || i}
                className={`mb-3 flex ${msg.sender === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 ${
                    msg.sender === "user"
                      ? `rounded-br-sm bg-[${accent}] text-white`
                      : msg.sender === "admin"
                      ? `rounded-bl-sm bg-[${primary}]/20 text-[${primary}]`
                      : `rounded-bl-sm bg-white/[0.06] text-[${textColor}]/90`
                  }`}
                >
                  {msg.sender === "admin" && (
                    <div className="mb-1 flex items-center gap-1 text-xs font-medium text-[primary]">
                      <HeadphonesIcon className="h-3 w-3" />
                      {adminName}
                    </div>
                  )}
                  <p className="text-sm">{msg.content}</p>
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-bl-sm bg-white/[0.06] px-3 py-2" style={{ color: mutedColor }}>
                  <Loader2 className="h-4 w-4 animate-spin" style={{ color: textColor }} />
                </div>
              </div>
            )}

            {waitingAdmin && (
              <div className="rounded-lg bg-[primary]/10 p-2 text-center text-xs text-[primary]">
                Aguardando atendente...
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Admin confirmation */}
          {showAdminRequest && !waitingAdmin && (
            <div className="border-t border-white/[0.06] p-3">
              <p className="mb-2 text-xs" style={{ color: mutedColor }}>Deseja falar com um atendente humano?</p>
              <div className="flex gap-2">
                <button
                  onClick={() => setShowAdminRequest(false)}
                  className="flex-1 rounded-lg bg-white/[0.04] px-3 py-1.5 text-xs"
                  style={{ color: mutedColor }}
                >
                  Não, obrigado
                </button>
                <button
                  onClick={() => { setShowAdminRequest(false); setShowAdminButton(true); }}
                  className="flex-1 rounded-lg bg-[primary] px-3 py-1.5 text-xs font-medium text-black"
                >
                  Sim
                </button>
              </div>
            </div>
          )}

          {/* Admin button (shown after user confirms) */}
          {showAdminButton && !waitingAdmin && session?.status !== "com_admin" && (
            <div className="border-t border-white/[0.06] p-2">
              <button
                onClick={() => { setShowAdminButton(false); requestAdmin(); }}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[primary]/10 px-3 py-2 text-sm text-[primary] transition-colors hover:bg-[primary]/20"
              >
                <HeadphonesIcon className="h-4 w-4" />
                Falar com atendente
              </button>
            </div>
          )}

          {/* Input */}
          {session?.status === "encerrado" ? (
            <div
              className="border-t border-white/[0.06] p-3"
              style={{
                paddingBottom: isMobile ? "calc(0.75rem + env(safe-area-inset-bottom))" : undefined,
              }}
            >
              <button
                onClick={resetChat}
                className="flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-opacity hover:opacity-80"
                style={{
                  backgroundColor: `color-mix(in srgb, ${accent} 18%, transparent)`,
                  color: accent,
                }}
              >
                <MessageCircle className="h-4 w-4" />
                Iniciar nova conversa
              </button>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="flex items-center gap-2 border-t border-white/[0.06] p-3"
              style={{
                paddingBottom: isMobile ? "calc(0.75rem + env(safe-area-inset-bottom))" : undefined,
              }}
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Digite sua mensagem..."
                className="flex-1 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-sm outline-none focus:border-[accent]/50"
                disabled={loading}
                style={{ color: textColor, fontSize: isMobile ? 16 : undefined }}
                enterKeyHint="send"
                autoComplete="off"
              />
              <button
                type="submit"
                disabled={!input.trim() || loading}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white transition-colors hover:opacity-80 disabled:opacity-50"
                style={{ backgroundColor: accent }}
                aria-label="Enviar"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          )}
        </div>
      )}
    </>
  );
}
