/**
 * Filtros unificados para pedidos - USE ESTE ARQUIVO EM TODAS AS PÁGINAS
 * 
 * Isso garante que Pedidos, Dashboard e Relatórios mostrem os MESMOS números.
 * 
 * Substitua as funções isFullyDelegated, estaOcultoDoGeral, etc. nas 3 páginas
 * pelas importações deste arquivo.
 */

import { dataSP, diasAte } from "./agendamento";

export type PeriodOption = "today" | "yesterday" | "week" | "month" | "quarter" | "year" | "qualquer" | "hoje" | "7" | "30" | "mes";
export type StatusFilter = "todos" | "abertos" | "pendente" | "orcamento_enviado" | "em_andamento" | "pronto" | "entregue" | "concluido" | "cancelado";
export type TypeFilter = "all" | "servico" | "produto" | "agendamento";

export interface OrderWithItems {
  id: string;
  status: string;
  created_at: string;
  is_scheduled: boolean;
  items?: OrderItem[];
  service_orders?: ServiceOrder[];
}

export interface OrderItem {
  id: number;
  order_id: string;
  item_type: "servico" | "produto";
  item_name: string | null;
  service_type: "convencional" | "inverter" | null;
  partner_id?: string | null | undefined;
  service_order_id?: string | null | undefined;
  scheduled_date: string | null;
  price: number | null;
  quantity: number;
}

export interface ServiceOrder {
  id: string;
  order_id: string | null;
  order_item_id?: number | null;
  partner_id: string;
  status: string;
}

/**
 * Verifica se um pedido está "totalmente delegado" a parceiros.
 * 
 * REGRA UNIFICADA: Um pedido é fully delegated se TODOS os itens são serviços
 * E cada item tem partner_id OU service_order_id OU tem service_order vinculada via order_item_id.
 * 
 * Esta é a lógica da página Pedidos (mais completa), adotada como padrão.
 */
export function isFullyDelegated(order: OrderWithItems): boolean {
  const items = order.items || [];
  if (items.length === 0) return false;
  
  return items.every((item) => {
    if (item.item_type !== "servico") return false;
    return (
      !!item.partner_id ||
      !!item.service_order_id ||
      (order.service_orders || []).some(
        (so) => (so as { order_item_id?: number }).order_item_id === item.id
      )
    );
  });
}

/**
 * Verifica se um pedido tem oferta de parceiro ativa (service_order_id em algum item).
 * Usado no Dashboard para excluir de "Pedidos Pendentes".
 */
export function hasPartnerOffer(order: OrderWithItems): boolean {
  return (order.items || []).some((item) => !!item.service_order_id);
}

/**
 * Obtém a data de agendamento do pedido (menor scheduled_date dos itens).
 * Retorna null se não houver agendamento ou se pedido finalizado.
 */
export function getAgendamentoData(order: OrderWithItems): string | null {
  if (!order.is_scheduled) return null;
  
  const FINALIZED_STATUSES = ["concluido", "cancelado", "pronto", "entregue"];
  if (FINALIZED_STATUSES.includes(order.status)) return null;
  
  const items = order.items || [];
  let menor: string | null = null;
  let menorTs = Infinity;
  
  for (const item of items) {
    const valor = item.scheduled_date;
    if (!valor) continue;
    const ts = new Date(valor).getTime();
    if (Number.isNaN(ts)) continue;
    if (ts < menorTs) {
      menorTs = ts;
      menor = valor;
    }
  }
  
  return menor;
}

/**
 * Regra dos 30 dias: agendamento a mais de 30 dias no futuro fica de fora
 * do filtro "Geral" (e "Serviços"/"Produtos"), aparecendo só no filtro "Agendamento".
 * 
 * USAR ESTA FUNÇÃO EM TODAS AS PÁGINAS para consistência.
 */
export function estaOcultoDoGeral(order: OrderWithItems, hoje: Date = new Date()): boolean {
  const agendamento = getAgendamentoData(order);
  if (!agendamento) return false;
  
  const dias = diasAte(agendamento, hoje);
  if (dias === null) return false;
  return dias > 30;
}

/**
 * Filtra pedidos por status.
 * "todos" = todos, "abertos" = não finalizados, resto = status específico.
 */
export function passaNoStatus(order: OrderWithItems, statusFilter: StatusFilter): boolean {
  const FINALIZED_STATUSES = ["concluido", "cancelado", "pronto", "entregue"];
  
  if (statusFilter === "todos") return true;
  if (statusFilter === "abertos") return !FINALIZED_STATUSES.includes(order.status);
  return order.status === statusFilter;
}

/**
 * Filtra pedidos por período (baseado em created_at).
 * 
 * PERÍODOS PADRONIZADOS:
 * - "qualquer" / "month" (dashboard) = mês calendário atual (1º a último dia)
 * - "hoje" / "today" = hoje
 * - "7" / "week" = últimos 7 dias
 * - "30" = últimos 30 dias corridos
 * - "mes" = mês calendário atual
 */
export function noPeriodo(order: OrderWithItems, periodoFilter: PeriodOption, agora: Date = new Date()): boolean {
  if (periodoFilter === "qualquer") return true;
  
  const criado = new Date(order.created_at);
  if (Number.isNaN(criado.getTime())) return false;
  
  // Normaliza para início do dia para comparação justa
  const criadoDia = new Date(criado);
  criadoDia.setHours(0, 0, 0, 0);
  
  const hoje = new Date(agora);
  hoje.setHours(0, 0, 0, 0);
  
  // "month" (dashboard/relatórios) e "mes" (pedidos) = mês calendário atual (1º a último dia)
  if (periodoFilter === "month" || periodoFilter === "mes") {
    return (
      criadoDia.getMonth() === hoje.getMonth() &&
      criadoDia.getFullYear() === hoje.getFullYear()
    );
  }
  
  if (periodoFilter === "hoje" || periodoFilter === "today") {
    return criadoDia.getTime() === hoje.getTime();
  }
  
  if (periodoFilter === "7" || periodoFilter === "week") {
    const seteDiasAtras = new Date(hoje);
    seteDiasAtras.setDate(seteDiasAtras.getDate() - 7);
    return criadoDia >= seteDiasAtras;
  }
  
  if (periodoFilter === "30") {
    const trintaDiasAtras = new Date(hoje);
    trintaDiasAtras.setDate(trintaDiasAtras.getDate() - 30);
    return criadoDia >= trintaDiasAtras;
  }
  
  if (periodoFilter === "quarter") {
    const trimestreAtras = new Date(hoje);
    trimestreAtras.setMonth(trimestreAtras.getMonth() - 3);
    return criadoDia >= trimestreAtras;
  }
  
  if (periodoFilter === "year") {
    const anoAtras = new Date(hoje);
    anoAtras.setFullYear(anoAtras.getFullYear() - 1);
    return criadoDia >= anoAtras;
  }
  
  return true;
}

/**
 * Filtra pedidos por tipo (Geral, Serviços, Produtos, Agendamento).
 * Aplica a regra dos 30 dias para esconder agendamentos futuros > 30 dias.
 */
export function passaNoTipo(order: OrderWithItems, typeFilter: TypeFilter, hoje: Date = new Date()): boolean {
  const agendamento = getAgendamentoData(order);
  
  if (typeFilter === "agendamento") {
    return !!agendamento;
  }
  
  // Esconde agendamentos > 30 dias do futuro dos filtros Geral/Serviços/Produtos
  if (estaOcultoDoGeral(order, hoje)) return false;
  
  if (typeFilter === "all") return true;
  
  const hasServico = (order.items || []).some((i) => i.item_type === "servico");
  const hasProduto = (order.items || []).some((i) => i.item_type === "produto");
  
  if (typeFilter === "servico") return hasServico;
  if (typeFilter === "produto") return hasProduto;
  
  return true;
}

/**
 * Filtro mestre que combina todos os filtros.
 * USE ESTA FUNÇÃO EM TODAS AS PÁGINAS.
 */
export function filtrarPedidos(
  orders: OrderWithItems[],
  filtros: {
    search?: string;
    typeFilter?: TypeFilter;
    statusFilter?: StatusFilter;
    periodoFilter?: PeriodOption;
  },
  hoje: Date = new Date()
): OrderWithItems[] {
  const { search = "", typeFilter = "all", statusFilter = "todos", periodoFilter = "qualquer" } = filtros;
  
  const searchLower = search.toLowerCase();
  
  return orders.filter((order) => {
    // 1. Fully delegated - sempre escondido
    if (isFullyDelegated(order)) return false;
    
    // 2. Busca
    if (search) {
      const matchesSearch =
        order.id.toLowerCase().includes(searchLower) ||
        order.items?.some(
          (item) => 
            item.item_name?.toLowerCase().includes(searchLower) ||
            item.item_type === "servico" // placeholder para busca por nome de serviço
        ) ||
        false;
      if (!matchesSearch) return false;
    }
    
    // 3. Status
    if (!passaNoStatus(order, statusFilter)) return false;
    
    // 4. Período
    if (!noPeriodo(order, periodoFilter, hoje)) return false;
    
    // 5. Tipo (com regra dos 30 dias)
    if (!passaNoTipo(order, typeFilter, hoje)) return false;
    
    return true;
  });
}

/**
 * Calcula receita própria (itens SEM parceiro) por pedido.
 * Usado em Dashboard e Relatórios.
 */
export function calcularReceitaPropriaPorPedido(
  orders: OrderWithItems[]
): Record<string, number> {
  const receitaPorPedido: Record<string, number> = {};
  
  orders.forEach((order) => {
    let total = 0;
    (order.items || []).forEach((item) => {
      if (item.partner_id || item.service_order_id) return;
      total += Number(item.price || 0) * (item.quantity || 1);
    });
    receitaPorPedido[order.id] = total;
  });
  
  return receitaPorPedido;
}

/**
 * Conta pedidos do período (para KPI "Pedidos no Período" do Dashboard).
 * Não filtra por status, apenas por período e fully delegated.
 */
export function contarPedidosNoPeriodo(
  orders: OrderWithItems[],
  periodoFilter: PeriodOption = "month",
  hoje: Date = new Date()
): number {
  return orders.filter((o) => 
    !isFullyDelegated(o) && noPeriodo(o, periodoFilter, hoje)
  ).length;
}

/**
 * Conta pedidos pendentes (para KPI "Pedidos Pendentes" do Dashboard).
 * Exclui pedidos com oferta de parceiro ativa.
 */
export function contarPedidosPendentes(
  orders: OrderWithItems[],
  periodoFilter: PeriodOption = "month",
  hoje: Date = new Date()
): number {
  return orders.filter((o) => 
    !isFullyDelegated(o) && 
    !hasPartnerOffer(o) &&
    noPeriodo(o, periodoFilter, hoje) &&
    ["pendente", "orcamento_enviado", "em_andamento"].includes(o.status)
  ).length;
}