/**
 * Templates de Push Notification — AR Consertos
 *
 * Cada tipo de evento tem seu próprio visual (ícone, cor, categoria, ações).
 * O payload é enviado ao Service Worker que renderiza a notificação nativa.
 */

export type PushCategory =
  | "partner"
  | "chat"
  | "order"
  | "payment"
  | "schedule"
  | "system"
  | "test";

export type PushPriority = "low" | "normal" | "high";

export interface PushAction {
  action: string;
  title: string;
}

export interface PushPayload {
  title: string;
  message: string;
  url?: string;
  icon?: string;
  badge?: string;
  image?: string;
  tag?: string;
  category?: PushCategory;
  priority?: PushPriority;
  actions?: PushAction[];
  data?: Record<string, unknown>;
}

/** Metadados visuais por categoria */
export const CATEGORY_META: Record<
  PushCategory,
  { label: string; emoji: string; icon: string; color: string }
> = {
  partner: {
    label: "Parceiros",
    emoji: "🤝",
    icon: "/icons/icon-96x96.png",
    color: "#C9A84C",
  },
  chat: {
    label: "Chat",
    emoji: "💬",
    icon: "/icons/icon-96x96.png",
    color: "#3B82F6",
  },
  order: {
    label: "Pedido",
    emoji: "📦",
    icon: "/icons/icon-96x96.png",
    color: "#8B5CF6",
  },
  payment: {
    label: "Pagamento",
    emoji: "💰",
    icon: "/icons/icon-96x96.png",
    color: "#10B981",
  },
  schedule: {
    label: "Agendamento",
    emoji: "📅",
    icon: "/icons/icon-96x96.png",
    color: "#F59E0B",
  },
  system: {
    label: "Sistema",
    emoji: "⚙️",
    icon: "/icons/icon-96x96.png",
    color: "#64748B",
  },
  test: {
    label: "Teste",
    emoji: "🧪",
    icon: "/icons/icon-96x96.png",
    color: "#E30613",
  },
};

/* ──────────────────────────────────────────────────────────
 * TEMPLATES POR EVENTO
 * ────────────────────────────────────────────────────────── */

export const pushTemplates = {
  /** Oferta aceita por parceiro */
  offer_accepted: (p: { partnerName?: string; serviceName?: string; orderRef?: string }): PushPayload => ({
    title: "✅ Oferta aceita",
    message: p.partnerName
      ? `${p.partnerName} aceitou a oferta${p.serviceName ? ` para ${p.serviceName}` : ""}.${p.orderRef ? ` Pedido #${p.orderRef}.` : ""}`
      : `Uma oferta foi aceita${p.serviceName ? ` para ${p.serviceName}` : ""}.`,
    category: "partner",
    priority: "high",
    tag: "partner-offer-accepted",
    url: "/private/pedidos",
    actions: [
      { action: "view", title: "Ver pedido" },
      { action: "dismiss", title: "Dispensar" },
    ],
    data: { partnerName: p.partnerName, serviceName: p.serviceName, orderRef: p.orderRef },
  }),

  /** Serviço concluído (cliente + admin) */
  service_completed: (p: { partnerName?: string; serviceName?: string; orderRef?: string }): PushPayload => ({
    title: "🎉 Serviço concluído",
    message: `${p.serviceName || "Seu serviço"}${p.partnerName ? ` com ${p.partnerName}` : ""} foi finalizado${p.orderRef ? ` — pedido #${p.orderRef}` : ""}. Avalie o atendimento!`,
    category: "partner",
    priority: "high",
    tag: "service-completed",
    url: "/historico",
    actions: [
      { action: "rate", title: "Avaliar" },
      { action: "view", title: "Ver detalhes" },
    ],
    data: { partnerName: p.partnerName, serviceName: p.serviceName, orderRef: p.orderRef },
  }),

  /** Serviço iniciado */
  service_started: (p: { partnerName?: string; serviceName?: string; orderRef?: string }): PushPayload => ({
    title: "🚗 Serviço iniciado",
    message: `${p.partnerName || "O técnico"} está a caminho${p.serviceName ? ` para realizar ${p.serviceName}` : ""}.${p.orderRef ? ` Pedido #${p.orderRef}.` : ""}`,
    category: "partner",
    priority: "normal",
    tag: "service-started",
    url: "/historico",
    data: { partnerName: p.partnerName, serviceName: p.serviceName, orderRef: p.orderRef },
  }),

  /** Serviço cancelado */
  service_cancelled: (p: { partnerName?: string; serviceName?: string; reason?: string; orderRef?: string }): PushPayload => ({
    title: "⚠️ Serviço cancelado",
    message: `${p.serviceName || "O serviço"}${p.partnerName ? ` de ${p.partnerName}` : ""} foi cancelado.${p.reason ? ` Motivo: ${p.reason}.` : ""}`,
    category: "partner",
    priority: "high",
    tag: "service-cancelled",
    url: "/historico",
    data: { partnerName: p.partnerName, serviceName: p.serviceName, reason: p.reason, orderRef: p.orderRef },
  }),

  /** Pagamento recebido */
  payment_received: (p: { clientName?: string; amount?: number; partnerName?: string }): PushPayload => ({
    title: "💰 Pagamento confirmado",
    message: p.amount
      ? `R$ ${p.amount.toFixed(2).replace(".", ",")} recebido${p.clientName ? ` de ${p.clientName}` : ""}${p.partnerName ? ` — parceiro ${p.partnerName}` : ""}.`
      : `Um pagamento foi confirmado${p.clientName ? ` — ${p.clientName}` : ""}.`,
    category: "payment",
    priority: "high",
    tag: "payment-received",
    url: "/parceiro/faturamento",
    actions: [
      { action: "view", title: "Ver faturamento" },
      { action: "dismiss", title: "Dispensar" },
    ],
    data: { clientName: p.clientName, amount: p.amount, partnerName: p.partnerName },
  }),

  /** Nova mensagem no chat */
  chat_message: (p: {
    senderName?: string;
    content: string;
    fromAdmin?: boolean;
    sessionId?: string;
  }): PushPayload => {
    const snippet = p.content.length > 120 ? `${p.content.slice(0, 117)}...` : p.content;
    return {
      title: p.fromAdmin ? "💬 Nova mensagem da AR Consertos" : "💬 Nova mensagem de cliente",
      message: p.senderName ? `${p.senderName}: ${snippet}` : snippet,
      category: "chat",
      priority: "high",
      tag: `chat-${p.sessionId || "new"}`,
      url: p.fromAdmin ? "/chat" : "/private/chat",
      actions: [
        { action: "reply", title: "Responder" },
        { action: "view", title: "Abrir chat" },
      ],
      data: { sessionId: p.sessionId, senderName: p.senderName },
    };
  },

  /** Mudança de status do pedido */
  order_status: (p: { orderRef: string; status: string; statusLabel?: string; description?: string }): PushPayload => {
    const s = p.status;
    const statusMeta: Record<string, { emoji: string; label: string; priority: PushPriority }> = {
      orcamento_enviado: { emoji: "📄", label: "Orçamento enviado", priority: "high" },
      em_andamento: { emoji: "🔧", label: "Em andamento", priority: "normal" },
      em_manutencao: { emoji: "🔬", label: "Em manutenção", priority: "normal" },
      pronto: { emoji: "✅", label: "Pronto", priority: "high" },
      pronto_para_retirada: { emoji: "📦", label: "Pronto para retirada", priority: "high" },
      entregue: { emoji: "🚚", label: "Entregue", priority: "high" },
      concluido: { emoji: "🎉", label: "Concluído", priority: "normal" },
      cancelado: { emoji: "❌", label: "Cancelado", priority: "high" },
    };
    const meta = statusMeta[s] || { emoji: "📋", label: p.statusLabel || s, priority: "normal" as PushPriority };

    return {
      title: `${meta.emoji} ${meta.label}`,
      message: p.description || `O pedido #${p.orderRef} está agora: ${meta.label}.`,
      category: "order",
      priority: meta.priority,
      tag: `order-${p.orderRef}`,
      url: "/historico",
      actions: [{ action: "view", title: "Ver pedido" }],
      data: { orderRef: p.orderRef, status: s },
    };
  },

  /** Lembrete de agendamento */
  schedule_reminder: (p: {
    orderRef?: string;
    clientName?: string;
    kind?: "atrasado" | "hoje" | "proxima_semana";
    date?: string;
    serviceName?: string;
  }): PushPayload => {
    const kindMeta = {
      atrasado: { emoji: "🔴", label: "Atrasado", priority: "high" as PushPriority },
      hoje: { emoji: "📅", label: "Hoje", priority: "high" as PushPriority },
      proxima_semana: { emoji: "🗓️", label: "Próxima semana", priority: "normal" as PushPriority },
    };
    const meta = kindMeta[p.kind || "hoje"];

    return {
      title: `${meta.emoji} ${meta.label}${p.orderRef ? ` — #${p.orderRef}` : ""}`,
      message: `${p.clientName || "Serviço"}${p.serviceName ? ` — ${p.serviceName}` : ""}${p.date ? ` marcado para ${p.date}` : ""}.`,
      category: "schedule",
      priority: meta.priority,
      tag: `schedule-${p.orderRef || "reminder"}`,
      url: "/private/pedidos",
      data: { orderRef: p.orderRef, clientName: p.clientName, kind: p.kind },
    };
  },

  /** Nova oferta disponível para o parceiro */
  service_offer_available: (p: {
    category: string;
    expirationHours?: number;
    commissionPercentage?: number;
    serviceName?: string;
    clientName?: string;
    orderRef?: string;
    distance?: string;
    estimatedValue?: number;
  }): PushPayload => {
    const info: string[] = [];
    if (p.commissionPercentage != null) info.push(`Comissão ${p.commissionPercentage}%`);
    if (p.expirationHours) info.push(`Expira em ${p.expirationHours}h`);
    if (p.estimatedValue) info.push(`Valor R$ ${p.estimatedValue.toFixed(2).replace(".", ",")}`);
    if (p.distance) info.push(p.distance);

    // Linha 1: quem é o serviço / pra quem
    const headline = [
      p.serviceName || p.category,
      p.clientName ? `para ${p.clientName}` : null,
      p.orderRef ? `#${p.orderRef}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    return {
      title: "🔔 Nova oferta disponível",
      message: `${headline}${info.length ? ` — ${info.join(" • ")}` : ""}`,
      category: "partner",
      priority: "high",
      tag: `offer-available-${p.orderRef || "new"}`,
      url: "/parceiro/ofertas",
      actions: [
        { action: "view", title: "Ver oferta" },
        { action: "dismiss", title: "Dispensar" },
      ],
      data: {
        serviceCategory: p.category,
        clientName: p.clientName,
        commissionPercentage: p.commissionPercentage,
        expirationHours: p.expirationHours,
        estimatedValue: p.estimatedValue,
        orderRef: p.orderRef,
      },
    };
  },

  /** Alerta interno do painel */
  admin_alert: (p: { title: string; message: string; url?: string; severity?: "info" | "warn" | "error" }): PushPayload => {
    const sev = p.severity || "info";
    const sevMeta = {
      info: { emoji: "ℹ️", priority: "low" as PushPriority },
      warn: { emoji: "⚠️", priority: "high" as PushPriority },
      error: { emoji: "🚨", priority: "high" as PushPriority },
    };
    const meta = sevMeta[sev];

    return {
      title: `${meta.emoji} ${p.title}`,
      message: p.message,
      category: "system",
      priority: meta.priority,
      tag: "admin-alert",
      url: p.url || "/private/dashboard",
      data: { severity: sev },
    };
  },

  /** Novo pedido / agendamento — notifica o admin */
  new_order: (p: {
    orderRef: string;
    customerName?: string;
    total?: number;
    itemCount?: number;
    kind?: "produto" | "servico" | "misto";
  }): PushPayload => {
    const kindLabel =
      p.kind === "produto" ? "produto" : p.kind === "servico" ? "agendamento de serviço" : "pedido";
    const totalLine =
      p.total != null ? ` — R$ ${p.total.toFixed(2).replace(".", ",")}` : "";
    const countLine =
      p.itemCount ? ` (${p.itemCount} ${p.itemCount === 1 ? "item" : "itens"})` : "";
    return {
      title: "🛎️ Novo pedido recebido",
      message: `${p.customerName || "Um cliente"} fez um novo ${kindLabel}${countLine}${totalLine}.`,
      category: "order",
      priority: "high",
      tag: `new-order-${p.orderRef}`,
      url: "/private/pedidos",
      actions: [
        { action: "view", title: "Ver pedido" },
        { action: "dismiss", title: "Dispensar" },
      ],
      data: { orderRef: p.orderRef, customerName: p.customerName, total: p.total },
    };
  },

  /** Teste manual */
  test: (p: { message?: string; url?: string }): PushPayload => ({
    title: "🧪 Teste de Notificação",
    message: p.message || "Push recebido com sucesso! Se você viu isso, o sistema funciona.",
    category: "test",
    priority: "high",
    tag: "push-test",
    url: p.url || "/private/dashboard",
    actions: [{ action: "view", title: "Abrir painel" }],
    data: { test: true },
  }),
};

/**
 * Anexa metadados de categoria ao payload (para o SW renderizar)
 */
export function withCategoryMeta(payload: PushPayload): PushPayload {
  const meta = CATEGORY_META[payload.category || "system"];
  return {
    ...payload,
    icon: payload.icon || meta.icon,
    badge: payload.badge || "/icons/icon-96x96.png",
    data: {
      ...(payload.data || {}),
      categoryLabel: meta.label,
      categoryColor: meta.color,
      categoryEmoji: meta.emoji,
    },
  };
}
