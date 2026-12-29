import { createClient } from "@supabase/supabase-js";
import { sendPushToUsers } from "./push-server";
import { pushTemplates } from "./push-templates";

/**
 * Resolve alvos e envia push para eventos do fluxo de parceiros.
 * Usa service role (server-only, nunca expor ao client).
 */
export async function notifyPartnerEvent(
  event: "offer_accepted" | "service_completed" | "service_started" | "service_cancelled" | "payment_received",
  serviceOrderId: string,
  extra?: { partnerName?: string; serviceName?: string; reason?: string; clientName?: string; amount?: number }
): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return;

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: so } = await admin
    .from("service_orders")
    .select("id, order_id, client_name, accepted_by, partner_id")
    .eq("id", serviceOrderId)
    .maybeSingle();

  if (!so) return;

  const label = extra?.serviceName || "serviço";
  const orderRef = so.order_id ? String(so.order_id).slice(0, 6).toUpperCase() : undefined;

  const getAdminIds = async (): Promise<string[]> => {
    const { data: admins } = await admin
      .from("user_roles")
      .select("user_id")
      .eq("role", "admin");
    return (admins || []).map((a) => a.user_id as string).filter(Boolean);
  };

  if (event === "offer_accepted") {
    // Notificar apenas admins reais (user_roles)
    const adminIds = await getAdminIds();
    await sendPushToUsers(
      adminIds,
      pushTemplates.offer_accepted({
        partnerName: extra?.partnerName,
        serviceName: label,
        orderRef,
      })
    );
  }

  if (event === "service_completed" && so.order_id) {
    // Notificar cliente dono do pedido + admins
    const { data: order } = await admin
      .from("orders")
      .select("user_id")
      .eq("id", so.order_id)
      .maybeSingle();

    const adminIds = await getAdminIds();
    const ids = [
      ...(order?.user_id ? [order.user_id] : []),
      ...adminIds,
    ];
    await sendPushToUsers(
      ids,
      pushTemplates.service_completed({
        partnerName: extra?.partnerName,
        serviceName: label,
        orderRef,
      })
    );
  }

  if (event === "service_started" && so.order_id) {
    const { data: order } = await admin
      .from("orders")
      .select("user_id")
      .eq("id", so.order_id)
      .maybeSingle();
    if (order?.user_id) {
      await sendPushToUsers(
        [order.user_id],
        pushTemplates.service_started({
          partnerName: extra?.partnerName,
          serviceName: label,
          orderRef,
        })
      );
    }
  }

  if (event === "service_cancelled" && so.order_id) {
    const { data: order } = await admin
      .from("orders")
      .select("user_id")
      .eq("id", so.order_id)
      .maybeSingle();
    if (order?.user_id) {
      await sendPushToUsers(
        [order.user_id],
        pushTemplates.service_cancelled({
          partnerName: extra?.partnerName,
          serviceName: label,
          reason: extra?.reason,
          orderRef,
        })
      );
    }
  }

  if (event === "payment_received") {
    // Notificar parceiro que recebeu pagamento + admins
    let partnerUserId: string | null = null;
    const partnerId = so.accepted_by || so.partner_id;
    if (partnerId) {
      const { data: p } = await admin
        .from("partners")
        .select("user_id")
        .eq("id", partnerId)
        .maybeSingle();
      partnerUserId = p?.user_id || null;
    }
    const adminIds = await getAdminIds();
    const ids = [
      ...(partnerUserId ? [partnerUserId] : []),
      ...adminIds,
    ];
    await sendPushToUsers(
      ids,
      pushTemplates.payment_received({
        clientName: extra?.clientName || so.client_name,
        amount: extra?.amount,
        partnerName: extra?.partnerName,
      })
    );
  }
}

/**
 * Regra A: Notificação de Mensagens do Chat
 * Dispara apenas quando o destinatário NÃO estiver com o chat ativo/focado (active_chat_id != sessionId).
 */
export async function notifyChatMessage({
  sessionId,
  sender,
  content,
  adminId,
}: {
  sessionId: string;
  sender: "admin" | "user";
  content: string;
  adminId?: string | null;
}): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return;

  const adminClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: session } = await adminClient
    .from("chat_sessions")
    .select("id, user_id, admin_id")
    .eq("id", sessionId)
    .maybeSingle();

  if (!session) return;

  let recipientIds: string[] = [];

  if (sender === "admin") {
    // Enviado por admin -> destino é o cliente
    if (!session.user_id) return;
    recipientIds = [session.user_id];
  } else {
    // Enviado pelo cliente -> destino é o admin responsável ou todos os administradores
    if (session.admin_id) {
      recipientIds = [session.admin_id];
    } else {
      const { data: admins } = await adminClient
        .from("user_roles")
        .select("user_id")
        .eq("role", "admin");
      recipientIds = (admins || []).map((a) => a.user_id as string).filter(Boolean);
    }
  }

  if (recipientIds.length === 0) return;

  // Filtrar apenas destinatários cujo active_chat_id NÃO seja esta sessão
  const { data: profiles } = await adminClient
    .from("profiles")
    .select("id, active_chat_id")
    .in("id", recipientIds);

  const eligibleIds = (profiles || [])
    .filter((p) => p.active_chat_id !== sessionId)
    .map((p) => p.id);

  if (eligibleIds.length === 0) return;

  const snippet = content.length > 100 ? `${content.slice(0, 97)}...` : content;

  await sendPushToUsers(
    eligibleIds,
    pushTemplates.chat_message({
      senderName: sender === "admin" ? "AR Consertos" : undefined,
      content: snippet,
      fromAdmin: sender === "admin",
      sessionId,
    })
  );
}

/**
 * Regra B: Mudança de Status do Pedido
 * Dispara notificação push para o cliente em alterações de status críticos.
 */
export async function notifyOrderStatusChange({
  orderId,
  userId,
  newStatus,
}: {
  orderId: string | number;
  userId: string;
  newStatus: string;
}): Promise<void> {
  const criticalStatuses = [
    "orcamento_enviado",
    "em_andamento",
    "em_manutencao",
    "pronto",
    "pronto_para_retirada",
    "entregue",
    "concluido",
    "cancelado",
  ];

  if (!criticalStatuses.includes(newStatus)) return;

  const statusDescriptions: Record<string, string> = {
    orcamento_enviado: "Seu orçamento foi enviado! Acesse para aprovar.",
    em_andamento: "O conserto do seu aparelho está em andamento.",
    em_manutencao: "Seu equipamento entrou na bancada técnica.",
    pronto: "Seu aparelho está pronto! Pode retirar na oficina.",
    pronto_para_retirada: "Seu aparelho está pronto para retirada!",
    entregue: "Aparelho entregue com sucesso.",
    concluido: "Serviço finalizado com garantia de 90 dias.",
    cancelado: "O status do seu pedido foi atualizado para cancelado.",
  };

  const body = statusDescriptions[newStatus] || `O status do seu pedido mudou para: ${newStatus}`;
  const orderRef = String(orderId).slice(0, 6).toUpperCase();

  await sendPushToUsers(
    [userId],
    pushTemplates.order_status({
      orderRef,
      status: newStatus,
      description: body,
    })
  );
}

/**
 * Regra C: Notificações do Painel Administrativo
 * Espelha alertas internos gravados no painel para os celulares dos administradores.
 */
export async function notifyAdminInternalAlert({
  title,
  message,
  url = "/private/dashboard",
  severity = "info",
}: {
  title: string;
  message: string;
  url?: string;
  severity?: "info" | "warn" | "error";
}): Promise<void> {
  const sbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!sbUrl || !serviceKey) return;

  const adminClient = createClient(sbUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: admins } = await adminClient
    .from("user_roles")
    .select("user_id")
    .eq("role", "admin");

  const adminIds = (admins || []).map((a) => a.user_id as string).filter(Boolean);
  if (adminIds.length === 0) return;

  await sendPushToUsers(
    adminIds,
    pushTemplates.admin_alert({ title, message, url, severity })
  );
}

/**
 * Regra D: Novo Pedido / Agendamento — notifica os administradores.
 * Disparado server-side (service role) logo após a criação de um pedido.
 * Envia push para todos os admins (user_roles.role = 'admin').
 */
export async function notifyAdminNewOrder(orderId: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return;

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Dados do pedido + cliente
  const { data: order } = await admin
    .from("orders")
    .select("id, total, user_id, cliente:cliente_id(nome), user:user_id(full_name)")
    .eq("id", orderId)
    .maybeSingle();

  if (!order) return;

  // Itens do pedido (para contar e descobrir o tipo)
  const { data: items } = await admin
    .from("order_items")
    .select("item_type, quantity")
    .eq("order_id", orderId);

  const itemList = items || [];
  const itemCount = itemList.reduce((sum, i) => sum + (Number(i.quantity) || 1), 0);
  const hasProduct = itemList.some((i) => i.item_type === "produto");
  const hasService = itemList.some((i) => i.item_type === "servico");
  const kind: "produto" | "servico" | "misto" =
    hasProduct && hasService ? "misto" : hasProduct ? "produto" : "servico";

  const customerName =
    (order as { user?: { full_name?: string } }).user?.full_name ||
    (order as { cliente?: { nome?: string } }).cliente?.nome ||
    "Um cliente";

  const orderRef = String(orderId).slice(0, 6).toUpperCase();
  const total = order.total != null ? Number(order.total) : undefined;

  // Admins
  const { data: admins } = await admin
    .from("user_roles")
    .select("user_id")
    .eq("role", "admin");

  const adminIds = (admins || []).map((a) => a.user_id as string).filter(Boolean);
  if (adminIds.length === 0) return;

  await sendPushToUsers(
    adminIds,
    pushTemplates.new_order({ orderRef, customerName, total, itemCount, kind })
  );
}

