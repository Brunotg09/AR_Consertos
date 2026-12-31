"use client";
export const dynamic = "force-dynamic";

import PassarParaParceiroDialog from "@/components/admin/PassarParaParceiroDialog";
import RefundPaymentButton from "@/components/admin/RefundPaymentButton";
import EquipeValoresSection from "@/components/EquipeValoresSection";
import ServicePaymentDialog from "@/components/ServicePaymentDialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useServices } from "@/hooks/useServices";
import {
  dataAgendamento,
  dataParaISO,
  dataSP,
  estaOcultoDoGeral,
  situacaoDoSelo,
} from "@/lib/agendamento";
import { sendOrderEmail } from "@/lib/email";
import { generateOSPDF, generateSingleItemOSPDF, PDFCliente, PDFOrder, PDFOrderItem } from "@/lib/generateOSPDF";
import {
  getAgendamentoData,
  isFullyDelegated,
  noPeriodo as noPeriodoLib,
  passaNoStatus as passaNoStatusLib,
  type PeriodOption,
  type StatusFilter
} from "@/lib/orders-filters";
import { isPaymentStatusPaid, isPaymentStatusPartial } from "@/lib/order-status";
import { mapServiceToPartnerCategory } from "@/lib/partner-utils";
import { supabase, withTimeout } from "@/lib/supabase";
import { format, parse } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  Banknote,
  Building2,
  Calendar,
  Camera,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  CreditCard,
  DollarSign,
  FileText,
  LayoutGrid,
  Mail,
  Package,
  Phone,
  Plus,
  Printer,
  QrCode,
  Search,
  Star,
  Trash2,
  User,
  Users,
  Wrench,
  X
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

// Types
interface Cliente {
  id: number;
  nome: string;
  telefone: string | null;
  email: string | null;
  cpf: string | null;
  endereco: { cidade?: string; estado?: string } | null;
  user_id: string | null;
}

interface Product {
  id: number;
  name: string;
  price: number;
  stock: number;
  category: string | null;
  condition: string | null;
  images: string[] | null;
}

interface OrderItem {
  id: number;
  order_id: string;
  item_type: "servico" | "produto";
  item_id: string;
  item_name: string;
  service_type: "convencional" | "inverter" | null;
  quantity: number;
  price: number | null;
  payment_method: string | null;
  payment_status: string;
  status: string;
  payments: { date: string; amount: number; method: string; note?: string }[];
  amount_paid: number;
  scheduled_date: string | null;
  problem_description: string | null;
  diagnosis: string | null;
  completed_at: string | null;
  warranty_expires_at: string | null;
  product_category: string | null;
  product_condition: string | null;
  product_images: string[] | null;
  partner_id?: string | null;
  service_order_id?: string | null;
  teste_equipamento_ligado?: boolean;
  teste_funcao_principal?: boolean;
  teste_funcoes_secundarias?: boolean;
  teste_pecas_substituidas?: boolean;
  teste_funcionando_normalmente?: boolean;
  entrega_equipamento_entregue?: boolean;
  entrega_acessorios_conferidos?: boolean;
  entrega_equipamento_testado?: boolean;
  entrega_pagamento_registrado?: boolean;
  entrega_os_enviada?: boolean;
  entrega_garantia_disponibilizada?: boolean;
  entrega_data?: string | null;
  entrega_hora?: string | null;
}

interface Order {
  id: string;
  cliente_id: number | null;
  user_id: string | null;
  status: string;
  payment_method: string | null;
  payment_confirmed: boolean;
  total: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
  /** Marcador explícito de que ESTE pedido é um agendamento (não é automático). */
  is_scheduled: boolean;
  cliente?: Cliente;
  items?: OrderItem[];
  service_orders?: ServiceOrder[];
}

interface ServiceOrder {
  id: string;
  order_id: string | null;
  subscription_id: string | null;
  partner_id: string;
  client_name: string;
  address: string;
  scheduled_date: string;
  status: string;
  partner?: { full_name: string };
  total: number;
  commission_value: number;
  partner_value: number;
  payment_method: string | null;
  payment_status: string;
  amount_paid: number;
  payments: { date: string; amount: number; method: string; note?: string }[];
  // Oferta v2
  category?: string | null;
  commission_percentage?: number | null;
  offer_expires_at?: string | null;
  offered_to?: string[] | null;
  os_type?: string | null;
  accepted_by?: string | null;
  // Avaliação pública
  rating_token?: string | null;
  rated_at?: string | null;
  rating?: number | null;
  review?: string | null;
}

// WhatsApp notification simulator
function sendWhatsAppNotification(phone: string | null, message: string) {
  toast.success("Notificação WhatsApp simulada", {
    description: `Mensagem seria enviada para ${phone || "cliente"}`,
  });
}

/**
 * Tipos do filtro de pedido. A pílula deslizante herda a cor de cada tipo,
 * então o estado ativo continua codificado por cor só que agora dentro de
 * uma trilha única, em vez de quatro botões retangulares soltos.
 */
const TIPOS_PEDIDO = [
  { valor: "all", rotulo: "Geral", icone: LayoutGrid, cor: "#E30613" },
  { valor: "servico", rotulo: "Serviços", icone: Wrench, cor: "#E30613" },
  { valor: "produto", rotulo: "Produtos", icone: Package, cor: "#C9A84C" },
  {
    valor: "agendamento",
    rotulo: "Agendamento",
    icone: Calendar,
    cor: "#8B5CF6",
  },
] as const;

const ITEMS_PER_PAGE = 25;

export default function PedidosPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "servico" | "produto" | "agendamento">("all");
  // "todos" | "abertos" | um dos valores de orders.status
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("todos");
  // "qualquer" | "hoje" | "7" | "30" | "mes" (data de criação do pedido)
  const [periodoFilter, setPeriodoFilter] = useState<PeriodOption>("qualquer");
  const [expandedOrder, setExpandedOrder] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  // Reinicia para a primeira página sempre que os filtros mudarem
  useEffect(() => {
    setCurrentPage(1);
  }, [search, typeFilter, statusFilter, periodoFilter]);

  // Agendamento (editar depois de criado)
  const [agendamentoDialogOpen, setAgendamentoDialogOpen] = useState(false);
  const [agendamentoOrderId, setAgendamentoOrderId] = useState<string | null>(null);
  const [agendamentoData, setAgendamentoData] = useState("");
  const [agendamentoSalvando, setAgendamentoSalvando] = useState(false);
  /** Marcação de agendamento no form de Novo Pedido (fica desligada por padrão). */
  const [agendamentoMarcado, setAgendamentoMarcado] = useState(false);
  /** Marcação de agendamento no dialog de editar (reflete orders.is_scheduled). */
  const [agendamentoEditMarcado, setAgendamentoEditMarcado] = useState(false);

  // Dialogs
  const [newOrderDialogOpen, setNewOrderDialogOpen] = useState(false);
  const [editItemDialogOpen, setEditItemDialogOpen] = useState(false);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [deleteOrderDialogOpen, setDeleteOrderDialogOpen] = useState(false);
  const [deleteItemDialogOpen, setDeleteItemDialogOpen] = useState(false);
  const [completeServiceDialogOpen, setCompleteServiceDialogOpen] = useState(false);
  const [assignPartnerDialogOpen, setAssignPartnerDialogOpen] = useState(false);
  const [soPaymentDialogOpen, setSOPaymentDialogOpen] = useState(false);
  const [selectedSO, setSelectedSO] = useState<ServiceOrder | null>(null);
  const [soPaymentForm, setSOPaymentForm] = useState({ amount: "", method: "dinheiro" as "dinheiro" | "pix" | "cartao", note: "" });

  // Dialog: Equipe e Valores (admin)
  const [teamDialogOpen, setTeamDialogOpen] = useState(false);
  const [teamSO, setTeamSO] = useState<ServiceOrder | null>(null);

  // Selected items
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [selectedItem, setSelectedItem] = useState<OrderItem | null>(null);

  // Form states
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [profiles, setProfiles] = useState<{ id: string; full_name: string; phone: string | null }[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [clientSearch, setClientSearch] = useState("");
  const [selectedCliente, setSelectedCliente] = useState<Cliente | null>(null);
  const [newClientForm, setNewClientForm] = useState({ nome: "", telefone: "", email: "" });
  const [showNewClientForm, setShowNewClientForm] = useState(false);

  const [serviceSearch, setServiceSearch] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [orderItems, setOrderItems] = useState<{
    type: "servico" | "produto";
    id: string;
    name: string;
    serviceType?: "convencional" | "inverter";
    quantity: number;
    price: number | null;
    productStock?: number;
  }[]>([]);
  const [orderPaymentMethod, setOrderPaymentMethod] = useState<string>("");
  const [orderNotes, setOrderNotes] = useState("");
  const [orderScheduledDate, setOrderScheduledDate] = useState("");

  const [saving, setSaving] = useState(false);

  // Services from Supabase
  const { services: servicesData } = useServices({ activeOnly: true });

  // Payment form (removido: agora o diálogo de item usa ServicePaymentDialog)

  // Complete service form
  const [serviceDiagnosis, setServiceDiagnosis] = useState("");
  const [servicePrice, setServicePrice] = useState("");
  const [servicePhotos, setServicePhotos] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const [testeFinal, setTesteFinal] = useState<{
    equipamentoLigado: boolean;
    funcaoPrincipal: boolean;
    funcoesSecundarias: boolean;
    pecasSubstituidas: boolean;
    funcionandoNormalmente: boolean;
  }>({
    equipamentoLigado: false,
    funcaoPrincipal: false,
    funcoesSecundarias: false,
    pecasSubstituidas: false,
    funcionandoNormalmente: false,
  });

  const [entregaEquipamento, setEntregaEquipamento] = useState<{
    equipamentoEntregue: boolean;
    acessoriosConferidos: boolean;
    equipamentoTestado: boolean;
    pagamentoRegistrado: boolean;
    osEnviada: boolean;
    garantiaDisponibilizada: boolean;
    dataEntrega: string;
    horaEntrega: string;
  }>({
    equipamentoEntregue: false,
    acessoriosConferidos: false,
    equipamentoTestado: false,
    pagamentoRegistrado: false,
    osEnviada: false,
    garantiaDisponibilizada: false,
    dataEntrega: "",
    horaEntrega: "",
  });

  // Partner assignment state
  const [partners, setPartners] = useState<{ id: string; full_name: string; categories: string[] | null }[]>([]);
  const [selectedPartnerId, setSelectedPartnerId] = useState("");
  const [assigningPartner, setAssigningPartner] = useState(false);
  const [assignCategory, setAssignCategory] = useState<string>("");
  const [partnerSearch, setPartnerSearch] = useState("");
  const [showPartnerList, setShowPartnerList] = useState(false);

  // Passar para Parceiro (modo corrida)
  const [offerDialogOpen, setOfferDialogOpen] = useState(false);
  const [offerContext, setOfferContext] = useState<{
    orderId: string;
    itemId: number;
    clientName: string;
    clientPhone: string | null;
    address: string | null;
    total: number;
    category?: string;
    // Modo edição
    mode?: "create" | "edit";
    serviceOrderId?: string;
    initialData?: {
      status: string;
      category: string;
      commission_percentage: number;
      offer_expires_at: string | null;
      offered_to: string[] | null;
      os_type: string;
      accepted_by: string | null;
    };
  } | null>(null);

  const fetchOrders = useCallback(async () => {
    try {
      const { data: ordersData, error } = await supabase
        .from("orders")
        .select(`
          *,
          cliente:clientes(id, nome, telefone, email, cpf, endereco)
        `)
        .order("created_at", { ascending: false });

      if (error) {
        throw error;
      }

      const orderIds = (ordersData || []).map((o) => o.id);

      let allItems: OrderItem[] = [];
      let allServiceOrders: ServiceOrder[] = [];
      if (orderIds.length > 0) {
        const { data: itemsData } = await supabase
          .from("order_items")
          .select("*")
          .in("order_id", orderIds);
        allItems = itemsData || [];

        // service_orders tem DUAS FKs para partners (partner_id e accepted_by):
        // sem a FK explícita o PostgREST falha com PGRST201 e o select volta
        // null (as OS somiam silenciosamente da listagem do admin).
        const { data: soData, error: soError } = await supabase
          .from("service_orders")
          .select("*, partner:partners!service_orders_partner_id_fkey(full_name)")
          .in("order_id", orderIds);
        if (soError) console.error("[pedidos] service_orders:", soError.message);
        allServiceOrders = soData || [];
      }

      const ordersWithItems = (ordersData || []).map((order) => ({
        ...order,
        items: allItems.filter((item) => item.order_id === order.id),
        service_orders: allServiceOrders.filter((so) => so.order_id === order.id),
      }));

      setOrders(ordersWithItems);
    } catch (error) {
      toast.error("Erro ao carregar pedidos");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchClientes = useCallback(async () => {
    try {
      const result = await withTimeout(
        () => supabase
          .from("clientes")
          .select("id, nome, telefone, email, cpf, endereco, user_id")
          .order("nome"),
        8000,
        { data: [], error: null }
      );
      setClientes(result.data || []);
    } catch {
      setClientes([]);
    }
  }, []);

  const fetchProductos = useCallback(async () => {
    try {
      const { data } = await withTimeout(
        () => supabase
          .from("products")
          .select("id, name, price, stock, category, condition, images")
          .eq("active", true)
          .order("name"),
        8000,
        { data: null, error: null }
      );
      setProducts(data || []);
    } catch {
      setProducts([]);
    }
  }, []);

  const fetchProfiles = useCallback(async () => {
    try {
      const { data } = await withTimeout(
        () => supabase
          .from("profiles")
          .select("id, full_name, phone"),
        8000,
        { data: null, error: null }
      );
      setProfiles(data || []);
    } catch {
      setProfiles([]);
    }
  }, []);

  const fetchPartners = useCallback(async () => {
    try {
      const { data } = await withTimeout(
        () => supabase
          .from("partners")
          .select("id, full_name, categories")
          .eq("active", true)
          .order("full_name"),
        8000,
        { data: null, error: null }
      );
      setPartners(data || []);
    } catch {
      setPartners([]);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
    fetchClientes();
    fetchProductos();
    fetchProfiles();
    fetchPartners();
  }, [fetchOrders, fetchClientes, fetchProductos, fetchProfiles, fetchPartners]);

  // isFullyDelegated agora vem de @/lib/orders-filters (única fonte da verdade)
  // Pedido totalmente delegado (todos os itens = serviços com parceiro) → some da lista do admin

  // Filtered lists
  const FINALIZED_STATUSES = ["concluido", "cancelado", "pronto", "entregue"];

  /**
   * Data de agendamento do pedido só existe quando o admin MARCOU o pedido
   * como agendamento (`orders.is_scheduled`) e o pedido ainda não foi finalizado.
   *
   * Sem o marcador, uma data qualquer (ex.: a que o checkout grava sozinho em
   * todo pedido) nunca vira filtro "Agendamento", selo ou lembrete.
   *
   * Agora vem de @/lib/orders-filters (única fonte da verdade).
   */
  const agendamentoDoPedido = (order: Order): string | null => {
    return getAgendamentoData(order);
  };

  // passaNoStatus e noPeriodo vêm de @/lib/orders-filters (única fonte da verdade)
  // Wrappers locais passam os filtros de estado do componente
  const passaNoStatus = (order: Order): boolean => {
    return passaNoStatusLib(order, statusFilter);
  };

  const noPeriodo = (order: Order): boolean => {
    return noPeriodoLib(order, periodoFilter);
  };

  const filteredOrders = orders.filter((order) => {
    if (isFullyDelegated(order)) return false;

    const searchLower = search.toLowerCase();
    const matchesSearch =
      !search ||
      order.id.toLowerCase().includes(searchLower) ||
      order.cliente?.nome?.toLowerCase().includes(searchLower) ||
      order.cliente?.telefone?.includes(search) ||
      order.cliente?.email?.toLowerCase().includes(searchLower);

    if (!matchesSearch) return false;

    // Status e período valem pra TODOS os tipos (inclusive "Agendamento"),
    // senão o filtro de status seria ignorado quando há um filtro de tipo ativo.
    if (!passaNoStatus(order)) return false;
    if (!noPeriodo(order)) return false;

    // Regra dos 30 dias: com agendamento a mais de 30 dias, o pedido fica de
    // fora de Geral/Serviços/Produtos e só aparece no filtro "Agendamento".
    const agendamento = agendamentoDoPedido(order);

    if (typeFilter === "agendamento") {
      // Todos com data: futuros, dentro de 30 dias e atrasados
      return !!agendamento;
    }

    if (estaOcultoDoGeral(agendamento)) return false;

    if (typeFilter === "all") return true;

    const hasServico = (order.items || []).some((i) => i.item_type === "servico");
    const hasProduto = (order.items || []).some((i) => i.item_type === "produto");

    if (typeFilter === "servico") return hasServico;
    if (typeFilter === "produto") return hasProduto;
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ITEMS_PER_PAGE));
  const validCurrentPage = Math.min(Math.max(currentPage, 1), totalPages);
  const paginatedOrders = filteredOrders.slice(
    (validCurrentPage - 1) * ITEMS_PER_PAGE,
    validCurrentPage * ITEMS_PER_PAGE
  );

  // Vindo do sino: /private/pedidos?pedido=<id> expande e rola até o cartão.
  // window.location.search de propósito: useSearchParams() exige <Suspense> no build do Next 13.5.
  useEffect(() => {
    const pedido = new URLSearchParams(window.location.search).get("pedido");
    if (!pedido) return;

    setExpandedOrder(pedido);

    const index = filteredOrders.findIndex((o) => o.id === pedido);
    if (index !== -1) {
      setCurrentPage(Math.floor(index / ITEMS_PER_PAGE) + 1);
    }

    if (loading) return;

    const timer = setTimeout(() => {
      document
        .getElementById(`pedido-${pedido}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 300);

    return () => clearTimeout(timer);
  }, [loading, filteredOrders]);

  // O sino também avisa por evento: se a página já está aberta, o router.push do
  // ?pedido= não re-dispara o efeito de cima (as deps são [loading]), e clicar em
  // outra notificação precisaria reabrir de novo.
  useEffect(() => {
    const abrir = (evento: Event) => {
      const id = (evento as CustomEvent<string>).detail;
      if (!id) return;

      setExpandedOrder(id);

      const index = filteredOrders.findIndex((o) => o.id === id);
      if (index !== -1) {
        setCurrentPage(Math.floor(index / ITEMS_PER_PAGE) + 1);
      }

      // A lista pode ainda estar carregando tenta de novo antes de desistir.
      [300, 900].forEach((ms) => {
        window.setTimeout(() => {
          document
            .getElementById(`pedido-${id}`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, ms);
      });
    };

    window.addEventListener("abrir-pedido", abrir);
    return () => window.removeEventListener("abrir-pedido", abrir);
  }, [filteredOrders]);

  const filteredClientes = clientes.filter((c) =>
    c.nome.toLowerCase().includes(clientSearch.toLowerCase()) ||
    c.telefone?.includes(clientSearch) ||
    c.email?.toLowerCase().includes(clientSearch.toLowerCase())
  );

  const filteredProfiles = profiles.filter((p) =>
    (p.full_name.toLowerCase().includes(clientSearch.toLowerCase()) ||
     p.phone?.includes(clientSearch))
  );

  const selectProfileAsClient = (profile: { id: string; full_name: string; phone: string | null }) => {
    const existing = clientes.find((c) => c.user_id === profile.id);
    if (existing) {
      setSelectedCliente(existing);
    } else {
      setSelectedCliente({
        id: 0,
        nome: profile.full_name,
        telefone: profile.phone,
        email: null,
        cpf: null,
        endereco: null,
        user_id: profile.id,
      });
    }
    setClientSearch("");
  };

  const filteredServices = servicesData.filter((s) =>
    s.name.toLowerCase().includes(serviceSearch.toLowerCase()) ||
    s.category?.toLowerCase().includes(serviceSearch.toLowerCase())
  );

  const filteredProducts = products.filter((p) =>
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    p.category?.toLowerCase().includes(productSearch.toLowerCase())
  );

  // Helpers
  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
    }).format(value);
  };

  // Datas de agendamento SEMPRE passam por dataSP (America/Sao_Paulo) antes de
  // formatar: um date-only parseado como meia-noite UTC mostra o dia anterior
  // em UTC-3. new Date(valor) cru está proibido aqui.
  const formatarDia = (valor: string | null) => {
    const dia = dataSP(valor);
    if (!dia) return "";
    return format(parse(dia, "yyyy-MM-dd", new Date()), "dd/MM");
  };

  const formatarDiaLongo = (valor: string | null) => {
    const dia = dataSP(valor);
    if (!dia) return "";
    return format(parse(dia, "yyyy-MM-dd", new Date()), "dd 'de' MMMM 'de' yyyy", {
      locale: ptBR,
    });
  };

  const getStatusColor = (status: string) => {
    const colors: Record<string, string> = {
      pendente: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30",
      orcamento_enviado: "bg-cyan-500/20 text-cyan-400 border-cyan-500/30",
      em_andamento: "bg-purple-500/20 text-purple-400 border-purple-500/30",
      pronto: "bg-emerald-500/20 text-emerald-400 border-emerald-500/30",
      entregue: "bg-teal-500/20 text-teal-400 border-teal-500/30",
      concluido: "bg-green-500/20 text-green-400 border-green-500/30",
      cancelado: "bg-red-500/20 text-red-400 border-red-500/30",
    };
    return colors[status] || "bg-gray-500/20 text-gray-400 border-gray-500/30";
  };

  const getStatusLabel = (status: string) => {
    const labels: Record<string, string> = {
      pendente: "Pendente",
      orcamento_enviado: "Orçamento Enviado",
      em_andamento: "Em Andamento",
      pronto: "Pronto",
      entregue: "Entregue",
      concluido: "Concluído",
      cancelado: "Cancelado",
    };
    return labels[status] || status;
  };

  const STATUS_FLOW = [
    "pendente",
    "orcamento_enviado",
    "em_andamento",
    "pronto",
    "entregue",
    "concluido",
  ] as const;

  const getItemBorderColor = (item: OrderItem) => {
    if (item.item_type === "produto") return "border-l-[#C9A84C]";
    if (item.service_type === "inverter") return "border-l-[#8B5CF6]";
    return "border-l-[#E30613]";
  };

  const getPaymentSummary = (items: OrderItem[]) => {
    let totalPago = 0;
    let totalPendente = 0;

    items.forEach((item) => {
      const price = item.price || 0;
      if (item.payment_status === "pago") {
        totalPago += price * item.quantity;
      } else {
        totalPago += item.amount_paid || 0;
        totalPendente += (price * item.quantity) - (item.amount_paid || 0);
      }
    });

    return { totalPago, totalPendente };
  };

  const [sendEmailMap, setSendEmailMap] = useState<Record<string, boolean>>({});

  const updateOrderStatus = async (orderId: string, newStatus: string, sendEmail?: boolean) => {
    try {
      const order = orders.find((o) => o.id === orderId);

      // Verificação: entregue só pode ser marcado se completed_at estiver preenchido
      if (newStatus === "entregue") {
        const hasCompletedItem = order?.items?.some(
          (item) => item.completed_at && item.item_type === "servico"
        );
        if (!hasCompletedItem) {
          toast.error("Para marcar como 'Entregue', o serviço deve estar concluído primeiro");
          return;
        }
      }

      // Verificação: concluido só pode ser marcado se pagamento estiver pago
      if (newStatus === "concluido") {
        const hasUnpaidItems = order?.items?.some(
          (item) => item.payment_status !== "pago" && item.item_type !== "produto"
        );
        if (hasUnpaidItems) {
          toast.error("Para marcar como 'Concluído', todos os serviços devem estar pagos");
          return;
        }
      }

      const { error } = await supabase
        .from("orders")
        .update({ status: newStatus, updated_at: new Date().toISOString() })
        .eq("id", orderId);

      if (error) throw error;

      // WhatsApp notifications
      if (order?.cliente) {
        let statusMsg = "";
        if (newStatus === "em_andamento") {
          statusMsg = `Olá! Seu aparelho ${order.items?.[0]?.item_name || "está em manutenção"} está em andamento. Em breve entraremos em contato com mais detalhes.`;
        } else if (newStatus === "pronto") {
          statusMsg = `Olá! Seu aparelho ${order.items?.[0]?.item_name || "está pronto"} está pronto para retirada!`;
        } else if (newStatus === "entregue") {
          statusMsg = `Olá! Seu aparelho ${order.items?.[0]?.item_name || "foi entregue"} foi entregue com sucesso. Obrigado pela preferência!`;
        } else if (newStatus === "concluido") {
          statusMsg = `Olá! Seu aparelho ${order.items?.[0]?.item_name || "está concluído"} foi finalizado. Qualquer problema, entre em contato.`;
        }
        if (statusMsg) {
          sendWhatsAppNotification(order.cliente.telefone, statusMsg);
        }
      }

      // Email notification
      if (sendEmail) {
        sendOrderEmail({ type: "order_status_update", orderId, status: newStatus });
      }

      // Web Push notification (celular/PWA)
      fetch("/api/notifications/order-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, newStatus }),
      }).catch(() => {});

      toast.success(`Status atualizado para ${getStatusLabel(newStatus)}`);
      fetchOrders();
    } catch (error) {
      toast.error("Erro ao atualizar status");
    }
  };

  const updateItemStatus = async (item: OrderItem, newStatus: string) => {
    try {
      const updates: Record<string, any> = { status: newStatus };

      // Quando o serviço é concluído (pronto), preenche completed_at e garantia
      if (newStatus === "pronto" && !item.completed_at) {
        const completedAt = new Date();
        const warrantyExpires = new Date(completedAt);
        warrantyExpires.setDate(warrantyExpires.getDate() + 90);
        updates.completed_at = completedAt.toISOString();
        updates.warranty_expires_at = warrantyExpires.toISOString();
      }

      const { error } = await supabase
        .from("order_items")
        .update(updates)
        .eq("id", item.id);

      if (error) throw error;

      // Update order status based on all items use LOWEST status
      const order = orders.find((o) => o.id === item.order_id);
      if (order?.items) {
        const updatedItems = order.items.map((i) =>
          i.id === item.id ? { ...i, status: newStatus } : i
        );
        
        const statusPriority = [...STATUS_FLOW] as string[];
        
        // Filter out cancelled items
        const activeItems = updatedItems.filter((i) => i.status !== "cancelado");
        const allCancelled = activeItems.length === 0;
        
        let orderStatus = "pendente";
        
        if (allCancelled) {
          orderStatus = "cancelado";
        } else {
          // Use LOWEST status among active items
          orderStatus = "concluido";
          for (const currItem of activeItems) {
            const itemStatus = currItem.status || "pendente";
            if (statusPriority.indexOf(itemStatus) < statusPriority.indexOf(orderStatus)) {
              orderStatus = itemStatus;
            }
          }
        }

        await supabase
          .from("orders")
          .update({ status: orderStatus, updated_at: new Date().toISOString() })
          .eq("id", item.order_id);
      }

      toast.success(`Item atualizado para ${getStatusLabel(newStatus)}`);
      fetchOrders();
    } catch (error) {
      toast.error("Erro ao atualizar status do item");
    }
  };

  // Create order
  const addServiceToOrder = (service: typeof servicesData[0]) => {
    setOrderItems([
      ...orderItems,
      {
        type: "servico",
        id: service.service_id,
        name: service.name,
        serviceType: service.type,
        quantity: 1,
        price: service.price || null,
      },
    ]);
    setServiceSearch("");
  };

  const addProductToOrder = (product: Product) => {
    if (product.stock <= 0) {
      toast.error("Produto sem estoque");
      return;
    }
    setOrderItems([
      ...orderItems,
      {
        type: "produto",
        id: product.id.toString(),
        name: product.name,
        quantity: 1,
        price: product.price,
        productStock: product.stock,
      },
    ]);
    setProductSearch("");
  };

  const removeOrderItem = (index: number) => {
    setOrderItems(orderItems.filter((_, i) => i !== index));
  };

  const parseItemsInput = (text: string, type: "servico" | "produto") => {
    if (!text.trim()) return;
    const parts = text.split(/[,\/]/).map((s) => s.trim()).filter(Boolean);
    const newItems: typeof orderItems = parts.map((name) => ({
      type,
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      quantity: 1,
      price: null,
    }));
    setOrderItems([...orderItems, ...newItems]);
  };

  const updateItemQuantity = (index: number, quantity: number) => {
    const item = orderItems[index];
    if (item.type === "produto" && item.productStock && quantity > item.productStock) {
      toast.error(`Máximo disponível: ${item.productStock}`);
      return;
    }
    setOrderItems(
      orderItems.map((item, i) =>
        i === index ? { ...item, quantity } : item
      )
    );
  };

  const handleCreateOrder = async () => {
    if (!selectedCliente && !showNewClientForm) {
      toast.error("Selecione ou cadastre um cliente");
      return;
    }
    if (orderItems.length === 0) {
      toast.error("Adicione pelo menos um item");
      return;
    }

    setSaving(true);
    try {
      let clienteId = selectedCliente?.id;
      let userId = selectedCliente?.user_id || null;

      // Create new client if needed (from form or from profile)
      if (!clienteId || clienteId === 0) {
        const clientData = clienteId === 0
          ? { nome: selectedCliente!.nome, telefone: selectedCliente!.telefone, user_id: selectedCliente!.user_id }
          : { nome: newClientForm.nome, telefone: newClientForm.telefone || null, email: newClientForm.email || null };

        const { data: newClient, error: clientError } = await supabase
          .from("clientes")
          .insert([clientData])
          .select("id")
          .single();

        if (clientError) throw clientError;
        clienteId = newClient.id;
      }

      // Calculate total
      const total = orderItems.reduce((sum, item) => {
        if (item.type === "produto" && item.price) {
          return sum + item.price * item.quantity;
        }
        return sum;
      }, 0);

      // Create order with both cliente_id and user_id
      const { data: order, error: orderError } = await supabase
        .from("orders")
        .insert([{
          cliente_id: clienteId,
          user_id: userId,
          status: "pendente",
          payment_method: orderPaymentMethod || null,
          total,
          notes: orderNotes || null,
          // Só vira "agendamento" se o admin marcou E escolheu uma data.
          // Sem marcação, a Data de Início continua funcionando como sempre.
          is_scheduled: agendamentoMarcado && !!orderScheduledDate,
        }])
        .select("id")
        .single();

      if (orderError) throw orderError;

      // Create custom services/products in DB and get real IDs
      const resolvedItems: typeof orderItems = [];
      for (const item of orderItems) {
        if (item.id.startsWith("custom-")) {
          if (item.type === "servico") {
            const serviceId = `svc_custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const { data: newService, error: svcError } = await supabase
              .from("services")
              .insert([{
                service_id: serviceId,
                name: item.name,
                type: "convencional",
                active: false,
              }])
              .select("service_id")
              .single();
            if (svcError) throw svcError;
            resolvedItems.push({ ...item, id: newService.service_id });
          } else {
            const { data: newProduct, error: prodError } = await supabase
              .from("products")
              .insert([{
                name: item.name,
                price: 0,
                stock: 0,
                active: false,
              }])
              .select("id")
              .single();
            if (prodError) throw prodError;
            resolvedItems.push({ ...item, id: newProduct.id.toString() });
          }
        } else {
          resolvedItems.push(item);
        }
      }

      // Create order items
      const itemsToInsert = resolvedItems.map((item) => ({
        order_id: order.id,
        item_type: item.type,
        item_id: item.id,
        item_name: item.name,
        service_type: item.serviceType || null,
        quantity: item.quantity,
        price: item.price,
        payment_method: orderPaymentMethod || null,
        payment_status: "pendente",
        amount_paid: 0,
        product_category: item.type === "produto" ? products.find(p => p.id.toString() === item.id)?.category : null,
        product_condition: item.type === "produto" ? products.find(p => p.id.toString() === item.id)?.condition : null,
        scheduled_date: orderScheduledDate ? dataParaISO(orderScheduledDate) : null,
      }));

      const { error: itemsError } = await supabase
        .from("order_items")
        .insert(itemsToInsert);

      if (itemsError) throw itemsError;

      // Decrement stock for products
      for (const item of resolvedItems) {
        if (item.type === "produto") {
          await supabase.rpc("managed_decrement_stock", {
            product_id: parseInt(item.id),
            qty: item.quantity
          });
        }
      }

      toast.success("Pedido criado com sucesso");
      setNewOrderDialogOpen(false);
      resetNewOrderForm();
      fetchOrders();
    } catch (error) {
      toast.error("Erro ao criar pedido");
    } finally {
      setSaving(false);
    }
  };

  const resetNewOrderForm = () => {
    setSelectedCliente(null);
    setClientSearch("");
    setNewClientForm({ nome: "", telefone: "", email: "" });
    setShowNewClientForm(false);
    setServiceSearch("");
    setProductSearch("");
    setOrderItems([]);
    setOrderPaymentMethod("");
    setOrderNotes("");
    setOrderScheduledDate("");
    setAgendamentoMarcado(false);
  };

  // Agendamento: editar depois de criado. O MARCADOR mora em orders.is_scheduled
  // e a DATA nos itens (que é como o form de criação grava).
  const abrirAgendamentoDialog = (order: Order) => {
    // Prefe a data que já existe nos itens, mesmo sem marcação aí basta ligar
    // a caixa para transformar a Data de Início em agendamento de verdade.
    const data = dataAgendamento(order.items || []);
    setAgendamentoOrderId(order.id);
    setAgendamentoData((data ? dataSP(data) : null) || "");
    setAgendamentoEditMarcado(!!order.is_scheduled);
    setAgendamentoDialogOpen(true);
  };

  const salvarAgendamento = async () => {
    if (!agendamentoOrderId) return;

    if (agendamentoEditMarcado && !agendamentoData) {
      toast.error("Escolha a data do agendamento");
      return;
    }

    setAgendamentoSalvando(true);
    try {
      const { error: pedidoError } = await supabase
        .from("orders")
        .update({ is_scheduled: agendamentoEditMarcado })
        .eq("id", agendamentoOrderId);
      if (pedidoError) throw pedidoError;

      const { error } = await supabase
        .from("order_items")
        .update({
          scheduled_date: agendamentoData ? dataParaISO(agendamentoData) : null,
        })
        .eq("order_id", agendamentoOrderId);
      if (error) throw error;

      toast.success(
        agendamentoEditMarcado
          ? "Agendamento salvo"
          : "Pedido não é mais agendamento"
      );
      setAgendamentoDialogOpen(false);
      fetchOrders();
    } catch {
      toast.error("Erro ao salvar agendamento");
    } finally {
      setAgendamentoSalvando(false);
    }
  };

  // Payment handling cobrança real no item (PIX / Aproximação / Cartão / Dinheiro)
  const openPaymentDialog = (order: Order, item: OrderItem) => {
    setSelectedOrder(order);
    setSelectedItem(item);
    setPaymentDialogOpen(true);
  };

  /** Valor já pago no item o diálogo usa para confirmar PIX sem F5. */
  const fetchItemPaid = async (itemId: number): Promise<number> => {
    const { data } = await supabase
      .from("order_items")
      .select("amount_paid")
      .eq("id", itemId)
      .maybeSingle();
    return Number(data?.amount_paid || 0);
  };

  // Complete service
  const openCompleteServiceDialog = (order: Order, item: OrderItem) => {
    setSelectedOrder(order);
    setSelectedItem(item);
    setServiceDiagnosis(item.diagnosis || "");
    setServicePrice(item.price?.toString() || "");
    setServicePhotos(item.product_images || []);

    if (item.completed_at) {
      setTesteFinal({
        equipamentoLigado: item.teste_equipamento_ligado || false,
        funcaoPrincipal: item.teste_funcao_principal || false,
        funcoesSecundarias: item.teste_funcoes_secundarias || false,
        pecasSubstituidas: item.teste_pecas_substituidas || false,
        funcionandoNormalmente: item.teste_funcionando_normalmente || false,
      });
      setEntregaEquipamento({
        equipamentoEntregue: item.entrega_equipamento_entregue || false,
        acessoriosConferidos: item.entrega_acessorios_conferidos || false,
        equipamentoTestado: item.entrega_equipamento_testado || false,
        pagamentoRegistrado: item.entrega_pagamento_registrado || false,
        osEnviada: item.entrega_os_enviada || false,
        garantiaDisponibilizada: item.entrega_garantia_disponibilizada || false,
        dataEntrega: item.entrega_data || "",
        horaEntrega: item.entrega_hora || "",
      });
    } else {
      setTesteFinal({
        equipamentoLigado: false,
        funcaoPrincipal: false,
        funcoesSecundarias: false,
        pecasSubstituidas: false,
        funcionandoNormalmente: false,
      });
      setEntregaEquipamento({
        equipamentoEntregue: false,
        acessoriosConferidos: false,
        equipamentoTestado: false,
        pagamentoRegistrado: false,
        osEnviada: false,
        garantiaDisponibilizada: false,
        dataEntrega: new Date().toISOString().split("T")[0],
        horaEntrega: new Date().toTimeString().slice(0, 5),
      });
    }

    setCompleteServiceDialogOpen(true);
  };

  // Save diagnosis/price/photos WITHOUT completing
  const handleSaveServiceDetails = async () => {
    if (!selectedItem || !selectedOrder) return;

    if (!serviceDiagnosis.trim()) {
      toast.error("Preencha o diagnóstico");
      return;
    }

    if (!servicePrice || parseFloat(servicePrice) <= 0) {
      toast.error("Preencha o preço do serviço");
      return;
    }

    try {
      const { error } = await supabase
        .from("order_items")
        .update({
          diagnosis: serviceDiagnosis,
          price: parseFloat(servicePrice),
          product_images: servicePhotos.length > 0 ? servicePhotos : null,
          teste_equipamento_ligado: testeFinal.equipamentoLigado,
          teste_funcao_principal: testeFinal.funcaoPrincipal,
          teste_funcoes_secundarias: testeFinal.funcoesSecundarias,
          teste_pecas_substituidas: testeFinal.pecasSubstituidas,
          teste_funcionando_normalmente: testeFinal.funcionandoNormalmente,
          entrega_equipamento_entregue: entregaEquipamento.equipamentoEntregue,
          entrega_acessorios_conferidos: entregaEquipamento.acessoriosConferidos,
          entrega_equipamento_testado: entregaEquipamento.equipamentoTestado,
          entrega_pagamento_registrado: entregaEquipamento.pagamentoRegistrado,
          entrega_os_enviada: entregaEquipamento.osEnviada,
          entrega_garantia_disponibilizada: entregaEquipamento.garantiaDisponibilizada,
          entrega_data: entregaEquipamento.dataEntrega || null,
          entrega_hora: entregaEquipamento.horaEntrega || null,
        })
        .eq("id", selectedItem.id);

      if (error) throw error;

      // Update order total
      const orderTotal = (selectedOrder.items || [])
        .filter(i => i.id !== selectedItem.id)
        .reduce((sum, i) => sum + (i.price || 0) * i.quantity, 0)
        + parseFloat(servicePrice) * selectedItem.quantity;

      await supabase
        .from("orders")
        .update({ total: orderTotal })
        .eq("id", selectedOrder.id);

      toast.success("Dados salvos com sucesso");
      setCompleteServiceDialogOpen(false);
      fetchOrders();
    } catch (error) {
      toast.error("Erro ao salvar dados");
    }
  };

  // Complete service (mark as done)
  const handleCompleteService = async () => {
    if (!selectedItem || !selectedOrder) return;

    if (!serviceDiagnosis.trim()) {
      toast.error("Preencha o diagnóstico antes de concluir");
      return;
    }

    if (!servicePrice || parseFloat(servicePrice) <= 0) {
      toast.error("Preencha o preço antes de concluir");
      return;
    }

    try {
      const completedAt = new Date();
      const warrantyExpires = new Date(completedAt);
      warrantyExpires.setDate(warrantyExpires.getDate() + 90);

      const { error } = await supabase
        .from("order_items")
        .update({
          diagnosis: serviceDiagnosis,
          price: parseFloat(servicePrice),
          product_images: servicePhotos.length > 0 ? servicePhotos : null,
          completed_at: completedAt.toISOString(),
          warranty_expires_at: warrantyExpires.toISOString(),
          teste_equipamento_ligado: testeFinal.equipamentoLigado,
          teste_funcao_principal: testeFinal.funcaoPrincipal,
          teste_funcoes_secundarias: testeFinal.funcoesSecundarias,
          teste_pecas_substituidas: testeFinal.pecasSubstituidas,
          teste_funcionando_normalmente: testeFinal.funcionandoNormalmente,
          entrega_equipamento_entregue: entregaEquipamento.equipamentoEntregue,
          entrega_acessorios_conferidos: entregaEquipamento.acessoriosConferidos,
          entrega_equipamento_testado: entregaEquipamento.equipamentoTestado,
          entrega_pagamento_registrado: entregaEquipamento.pagamentoRegistrado,
          entrega_os_enviada: entregaEquipamento.osEnviada,
          entrega_garantia_disponibilizada: entregaEquipamento.garantiaDisponibilizada,
          entrega_data: entregaEquipamento.dataEntrega || null,
          entrega_hora: entregaEquipamento.horaEntrega || null,
        })
        .eq("id", selectedItem.id);

      if (error) throw error;

      // Update order total
      const orderTotal = (selectedOrder.items || [])
        .filter(i => i.id !== selectedItem.id)
        .reduce((sum, i) => sum + (i.price || 0) * i.quantity, 0)
        + parseFloat(servicePrice) * selectedItem.quantity;

      await supabase
        .from("orders")
        .update({ total: orderTotal })
        .eq("id", selectedOrder.id);

      toast.success("Serviço concluído com sucesso");
      setCompleteServiceDialogOpen(false);
      fetchOrders();
    } catch (error) {
      toast.error("Erro ao concluir serviço");
    }
  };

  // Upload photo for service
  const handleUploadServicePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (servicePhotos.length >= 4) {
      toast.error("Máximo de 4 fotos por serviço");
      return;
    }

    setUploadingPhoto(true);
    try {
      const fileExt = file.name.split(".").pop();
      const fileName = `service-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${fileExt}`;
      const filePath = `service-photos/${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from("products")
        .upload(filePath, file);

      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage
        .from("products")
        .getPublicUrl(filePath);

      if (urlData?.publicUrl) {
        setServicePhotos([...servicePhotos, urlData.publicUrl]);
        toast.success("Foto adicionada");
      }
    } catch (error) {
      toast.error("Erro ao enviar foto");
    } finally {
      setUploadingPhoto(false);
      e.target.value = "";
    }
  };

  const handleRemoveServicePhoto = (index: number) => {
    setServicePhotos(servicePhotos.filter((_, i) => i !== index));
  };

  // Delete handlers
  const openDeleteOrderDialog = (order: Order) => {
    setSelectedOrder(order);
    setDeleteOrderDialogOpen(true);
  };

  const handleDeleteOrder = async () => {
    if (!selectedOrder) return;

    try {
      // Estoque NÃO é incrementado aqui de propósito: o CASCADE que apaga
      // `order_items` dispara o trigger `on_cancel_or_delete_item`, que devolve
      // a quantidade UMA única vez. Estornar manualmente + trigger = estoque
      // voltando em dobro (mais do que o valor original).
      const { error } = await supabase
        .from("orders")
        .delete()
        .eq("id", selectedOrder.id);

      if (error) throw error;

      toast.success("Pedido removido");
      setDeleteOrderDialogOpen(false);
      fetchOrders();
    } catch (error) {
      toast.error("Erro ao remover pedido");
    }
  };

  // Partner assignment
  const openAssignPartnerDialog = (order: Order) => {
    setSelectedOrder(order);
    setSelectedPartnerId("");
    setPartnerSearch("");
    setShowPartnerList(false);
    const serviceItem = (order.items || []).find(
      (i) => i.item_type === "servico" && !i.completed_at
    );
    setAssignCategory(mapServiceToPartnerCategory(serviceItem?.item_name));
    setAssignPartnerDialogOpen(true);
  };

  const handleAssignPartner = async () => {
    if (!selectedOrder) {
      toast.error("Selecione um pedido.");
      return;
    }

    const serviceItem = (selectedOrder.items || []).find(
      (i) => i.item_type === "servico" && !i.completed_at
    );

    if (!serviceItem) {
      toast.error("Nenhum serviço pendente encontrado neste pedido.");
      return;
    }

    // Modo corrida: sem parceiro específico → oferta para TODOS da categoria
    if (!selectedPartnerId) {
      if (!assignCategory) return toast.error("Serviço sem categoria identificada.");
      setAssignPartnerDialogOpen(false);
      setOfferContext({
        orderId: selectedOrder.id,
        itemId: serviceItem.id,
        clientName: selectedOrder.cliente?.nome || "Cliente",
        clientPhone: selectedOrder.cliente?.telefone || null,
        address: formatAddress(selectedOrder.cliente?.endereco) || selectedOrder.notes || null,
        total: serviceItem.price || 0,
        category: assignCategory,
      });
      setOfferDialogOpen(true);
      return;
    }

    // Atribuição direta ao parceiro pesquisado
    setAssigningPartner(true);

    try {
      const { data, error } = await supabase.rpc("create_service_order", {
        p_order_id: selectedOrder.id,
        p_partner_id: selectedPartnerId,
        p_client_name: selectedOrder.cliente?.nome || "Cliente",
        p_client_cpf: selectedOrder.cliente?.cpf || null,
        p_client_phone: selectedOrder.cliente?.telefone || null,
        p_address: formatAddress(selectedOrder.cliente?.endereco) || null,
        p_scheduled_date: serviceItem.scheduled_date || null,
      });

      if (error) throw error;

      toast.success("Parceiro atribuído com sucesso! OS de campo criada.");
      setAssignPartnerDialogOpen(false);
      setSelectedPartnerId("");
      fetchOrders();
    } catch (error: any) {
      toast.error(error.message || "Erro ao atribuir parceiro.");
    } finally {
      setAssigningPartner(false);
    }
  };

  const formatAddress = (addr: unknown): string | null => {
    if (!addr) return null;
    if (typeof addr === "string") return addr;
    const a = addr as Record<string, string>;
    const parts = [a.rua, a.numero, a.bairro, a.cidade, a.estado].filter(Boolean);
    const cep = a.cep ? `CEP: ${a.cep}` : null;
    return [...parts, cep].filter(Boolean).join(", ") || null;
  };

  const openSOPaymentDialog = (so: ServiceOrder) => {
    setSelectedSO(so);
    const remaining = (Number(so.total) || 0) - (Number(so.amount_paid) || 0);
    setSOPaymentForm({ amount: remaining > 0 ? remaining.toFixed(2) : "", method: "dinheiro", note: "" });
    setSOPaymentDialogOpen(true);
  };

  const handleSOPayment = async () => {
    if (!selectedSO) return;
    const amount = parseFloat(soPaymentForm.amount);
    if (!amount || amount <= 0) { toast.error("Informe um valor válido."); return; }

    try {
      const { error } = await supabase.rpc("register_so_payment", {
        p_service_order_id: selectedSO.id,
        p_amount: amount,
        p_method: soPaymentForm.method,
        p_note: soPaymentForm.note || null,
      });
      if (error) throw error;
      toast.success("Pagamento registrado com sucesso!");
      setSOPaymentDialogOpen(false);
      setSelectedSO(null);
      fetchOrders();
    } catch (e: any) {
      toast.error(e.message || "Erro ao registrar pagamento.");
    }
  };

  const handlePrintOS = (order: Order) => {
    const pdfOrder: PDFOrder = {
      order_id: order.id,
      order_status: order.status,
      order_payment_method: order.payment_method,
      order_total: order.total,
      order_created_at: order.created_at,
      order_notes: order.notes || null,
      order_updated_at: order.updated_at || null,
      items: (order.items || []).map((item) => ({
        item_type: item.item_type,
        item_name: item.item_name,
        item_service_type: item.service_type,
        item_quantity: item.quantity,
        item_price: item.price,
        item_payment_status: item.payment_status,
        item_amount_paid: item.amount_paid,
        item_scheduled_date: item.scheduled_date || null,
        item_problem_description: item.problem_description,
        item_diagnosis: item.diagnosis,
        item_completed_at: item.completed_at,
        item_warranty_expires_at: item.warranty_expires_at,
        item_product_category: item.product_category,
        item_product_condition: item.product_condition,
        item_product_images: item.product_images || null,
        status: item.status || null,
        teste_equipamento_ligado: item.teste_equipamento_ligado,
        teste_funcao_principal: item.teste_funcao_principal,
        teste_funcoes_secundarias: item.teste_funcoes_secundarias,
        teste_pecas_substituidas: item.teste_pecas_substituidas,
        teste_funcionando_normalmente: item.teste_funcionando_normalmente,
        entrega_equipamento_entregue: item.entrega_equipamento_entregue,
        entrega_acessorios_conferidos: item.entrega_acessorios_conferidos,
        entrega_equipamento_testado: item.entrega_equipamento_testado,
        entrega_pagamento_registrado: item.entrega_pagamento_registrado,
        entrega_os_enviada: item.entrega_os_enviada,
        entrega_garantia_disponibilizada: item.entrega_garantia_disponibilizada,
        entrega_data: item.entrega_data,
        entrega_hora: item.entrega_hora,
      })),
    };

    const pdfCliente: PDFCliente = {
      nome: order.cliente?.nome || "Cliente não informado",
      cpf: order.cliente?.cpf || null,
      telefone: order.cliente?.telefone || null,
      whatsapp: null,
      email: order.cliente?.email || null,
      endereco: formatAddress(order.cliente?.endereco),
      forma_atendimento: null,
    };

    generateOSPDF(pdfOrder, pdfCliente, {
      nome: "A.R CONSERTOS",
      cnpj: "",
      endereco: "",
      telefone: "",
      email: "",
      site: "",
    });
  };

  const handlePrintItemOS = (order: Order, item: OrderItem) => {
    const pdfOrder: PDFOrder = {
      order_id: order.id,
      order_status: order.status,
      order_payment_method: order.payment_method,
      order_total: order.total,
      order_created_at: order.created_at,
      order_notes: order.notes || null,
      order_updated_at: order.updated_at || null,
      items: [],
    };

    const pdfItem: PDFOrderItem = {
      item_type: item.item_type,
      item_name: item.item_name,
      item_service_type: item.service_type,
      item_quantity: item.quantity,
      item_price: item.price,
      item_payment_status: item.payment_status,
      item_amount_paid: item.amount_paid,
      item_scheduled_date: item.scheduled_date || null,
      item_problem_description: item.problem_description,
      item_diagnosis: item.diagnosis,
      item_completed_at: item.completed_at,
      item_warranty_expires_at: item.warranty_expires_at,
      item_product_category: item.product_category,
      item_product_condition: item.product_condition,
      item_product_images: item.product_images || null,
      status: item.status || null,
      teste_equipamento_ligado: item.teste_equipamento_ligado,
      teste_funcao_principal: item.teste_funcao_principal,
      teste_funcoes_secundarias: item.teste_funcoes_secundarias,
      teste_pecas_substituidas: item.teste_pecas_substituidas,
      teste_funcionando_normalmente: item.teste_funcionando_normalmente,
      entrega_equipamento_entregue: item.entrega_equipamento_entregue,
      entrega_acessorios_conferidos: item.entrega_acessorios_conferidos,
      entrega_equipamento_testado: item.entrega_equipamento_testado,
      entrega_pagamento_registrado: item.entrega_pagamento_registrado,
      entrega_os_enviada: item.entrega_os_enviada,
      entrega_garantia_disponibilizada: item.entrega_garantia_disponibilizada,
      entrega_data: item.entrega_data,
      entrega_hora: item.entrega_hora,
    };

    const pdfCliente: PDFCliente = {
      nome: order.cliente?.nome || "Cliente não informado",
      cpf: order.cliente?.cpf || null,
      telefone: order.cliente?.telefone || null,
      whatsapp: null,
      email: order.cliente?.email || null,
      endereco: formatAddress(order.cliente?.endereco),
      forma_atendimento: null,
    };

    generateSingleItemOSPDF(pdfOrder, pdfItem, pdfCliente, {
      nome: "A.R CONSERTOS",
      cnpj: "",
      endereco: "",
      telefone: "",
      email: "",
      site: "",
    });
  };

  // Pílula do filtro de tipo: as colunas são iguais (grid-cols-4), então o
  // indicador ocupa exatamente 1/4 da trilha em qualquer largura sem medir
  // nada no cliente e sem dessincronizar em resize.
  const indiceTipo = Math.max(
    0,
    TIPOS_PEDIDO.findIndex((t) => t.valor === typeFilter)
  );
  const tipoAtivo = TIPOS_PEDIDO[indiceTipo] ?? TIPOS_PEDIDO[0];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-montserrat text-2xl font-bold text-white">Pedidos</h1>
          <p className="mt-1 text-sm text-white/50">Gerencie seus pedidos e ordens de serviço</p>
        </div>
        <Button
          onClick={() => setNewOrderDialogOpen(true)}
          className="rounded-xl bg-[#E30613] text-white hover:bg-[#E30613]/90"
        >
          <Plus className="mr-2 h-4 w-4" />
          Novo Pedido
        </Button>
      </div>

      {/* Painel único: busca + filtro de tipo + status/período */}
      <div className="rounded-2xl border border-white/[0.08] bg-gradient-to-b from-white/[0.055] to-white/[0.015] p-3 shadow-[0_24px_50px_-35px_rgba(0,0,0,0.95)] sm:p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por ID, cliente, telefone..."
              className="h-11 rounded-xl border-white/10 bg-black/30 pl-10 pr-9 text-white placeholder:text-white/30 focus-visible:border-[#E30613]/60 focus-visible:ring-[#E30613]/25"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Limpar busca"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div
            role="group"
            aria-label="Filtrar por tipo de pedido"
            className="relative grid grid-cols-4 rounded-full border border-white/10 bg-black/30 p-1"
          >
            {/* Pílula deslizante: sem gutter entre as colunas, então cada célula
                ocupa exatamente 1/4 da trilha e a pílula anda 100% do próprio
                tamanho por clique sem medir nada no cliente. */}
            <span
              aria-hidden
              className="absolute inset-y-1 left-1 w-[calc((100%_-_0.5rem)_/_4)] rounded-full transition-all duration-300 ease-out"
              style={{
                transform: `translateX(${indiceTipo * 100}%)`,
                backgroundColor: tipoAtivo.cor,
                boxShadow: `0 8px 22px -10px ${tipoAtivo.cor}`,
              }}
            />

            {TIPOS_PEDIDO.map((tipo) => {
              const Icone = tipo.icone;
              const ativo = typeFilter === tipo.valor;

              return (
                <button
                  key={tipo.valor}
                  type="button"
                  onClick={() => setTypeFilter(tipo.valor)}
                  aria-pressed={ativo}
                  className={`relative z-10 flex min-w-0 items-center justify-center gap-1 rounded-full px-0.5 py-2 text-[11px] font-medium transition-colors duration-200 sm:gap-1.5 sm:px-3 sm:text-[13px] ${
                    ativo ? "text-white" : "text-white/45 hover:text-white/85"
                  }`}
                >
                  <Icone className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
                  <span className="truncate">{tipo.rotulo}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-3">
          {/* Status */}
          <Select value={statusFilter} onValueChange={(value) => setStatusFilter(value as StatusFilter)}>
            <SelectTrigger
              className={`h-auto min-h-[44px] w-auto gap-2 rounded-xl px-3.5 py-1.5 text-left transition-colors ${
                statusFilter === "todos"
                  ? "border-white/10 bg-black/30 hover:border-white/25"
                  : "border-[#E30613]/45 bg-[#E30613]/10"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    statusFilter === "todos"
                      ? "bg-white/25"
                      : "bg-[#E30613] shadow-[0_0_8px_#E30613]"
                  }`}
                />
                <span className="flex flex-col items-start leading-none">
                  <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-white/35">
                    Status
                  </span>
                  <SelectValue className="mt-1.5 max-w-[150px] truncate text-[13px] font-medium text-white" />
                </span>
              </div>
            </SelectTrigger>
            <SelectContent className="border-white/10 bg-[#0f0f0f] text-white">
              <SelectItem value="todos">Todos os status</SelectItem>
              <SelectItem value="abertos">Em aberto</SelectItem>
              <SelectItem value="pendente">Pendente</SelectItem>
              <SelectItem value="orcamento_enviado">Orçamento Enviado</SelectItem>
              <SelectItem value="em_andamento">Em Andamento</SelectItem>
              <SelectItem value="pronto">Pronto</SelectItem>
              <SelectItem value="entregue">Entregue</SelectItem>
              <SelectItem value="concluido">Concluído</SelectItem>
              <SelectItem value="cancelado">Cancelado</SelectItem>
            </SelectContent>
          </Select>

          {/* Período */}
          <Select value={periodoFilter} onValueChange={(value) => setPeriodoFilter(value as PeriodOption)}>
            <SelectTrigger
              className={`h-auto min-h-[44px] w-auto gap-2 rounded-xl px-3.5 py-1.5 text-left transition-colors ${
                periodoFilter === "qualquer"
                  ? "border-white/10 bg-black/30 hover:border-white/25"
                  : "border-[#E30613]/45 bg-[#E30613]/10"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    periodoFilter === "qualquer"
                      ? "bg-white/25"
                      : "bg-[#E30613] shadow-[0_0_8px_#E30613]"
                  }`}
                />
                <span className="flex flex-col items-start leading-none">
                  <span className="text-[9px] font-semibold uppercase tracking-[0.18em] text-white/35">
                    Período
                  </span>
                  <SelectValue className="mt-1.5 max-w-[140px] truncate text-[13px] font-medium text-white" />
                </span>
              </div>
            </SelectTrigger>
            <SelectContent className="border-white/10 bg-[#0f0f0f] text-white">
              <SelectItem value="qualquer">Qualquer data</SelectItem>
              <SelectItem value="hoje">Criados hoje</SelectItem>
              <SelectItem value="7">Últimos 7 dias</SelectItem>
              <SelectItem value="30">Últimos 30 dias</SelectItem>
              <SelectItem value="mes">Este mês</SelectItem>
            </SelectContent>
          </Select>

          {(statusFilter !== "todos" || periodoFilter !== "qualquer") && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setStatusFilter("todos");
                setPeriodoFilter("qualquer");
              }}
              className="h-11 rounded-xl border-white/10 px-3.5 text-[13px] text-white/55 hover:border-white/25 hover:bg-white/[0.06] hover:text-white"
            >
              <X className="mr-1.5 h-3.5 w-3.5" />
              Limpar filtros
            </Button>
          )}

          <div className="ml-auto flex items-baseline gap-1.5 pl-2">
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/30">
              Resultado
            </span>
            <span className="font-montserrat text-sm font-bold tabular-nums text-white">
              {filteredOrders.length}
            </span>
            <span className="text-xs tabular-nums text-white/30">
              de {orders.length}
            </span>
          </div>
        </div>
      </div>

      {/* Orders List */}
      <div className="space-y-4">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#E30613] border-t-transparent" />
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="rounded-xl border border-white/[0.06] bg-[#0f0f0f] p-12 text-center">
            <p className="text-white/50">Nenhum pedido encontrado</p>
          </div>
        ) : (
          paginatedOrders.map((order) => {
            const paymentSummary = getPaymentSummary(order.items || []);
            const isExpanded = expandedOrder === order.id;
            const agendamentoData = agendamentoDoPedido(order);
            const situacaoAgendamento = situacaoDoSelo(agendamentoData);

            return (
              <div
                key={order.id}
                id={`pedido-${order.id}`}
                className="rounded-xl border border-white/[0.06] bg-[#0f0f0f] overflow-hidden"
              >
                {/* Order Card Header */}
                <div
                  className="flex cursor-pointer items-center justify-between p-4 hover:bg-white/[0.02]"
                  onClick={() => setExpandedOrder(isExpanded ? null : order.id)}
                >
                  <div className="flex items-center gap-4">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#E30613]/10">
                      <span className="text-xs font-bold text-[#E30613]">
                        #{order.id.slice(0, 4).toUpperCase()}
                      </span>
                    </div>
                    <div>
                      <p className="font-medium text-white">
                        {order.cliente?.nome || "Cliente não vinculado"}
                      </p>
                      <p className="text-xs text-white/50">
                        {format(new Date(order.created_at), "dd MMM yyyy 'às' HH:mm", { locale: ptBR })}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {/* Payment Summary */}
                    <div className="hidden sm:block text-right">
                      <div className="flex items-center gap-2 text-xs">
                        <CheckCircle className="h-3 w-3 text-green-400" />
                        <span className="text-green-400">{formatCurrency(paymentSummary.totalPago)}</span>
                      </div>
                      {paymentSummary.totalPendente > 0 && (
                        <div className="flex items-center gap-2 text-xs">
                          <Clock className="h-3 w-3 text-yellow-400" />
                          <span className="text-yellow-400">Pendente {formatCurrency(paymentSummary.totalPendente)}</span>
                        </div>
                      )}
                    </div>

                    {/* Selo de agendamento */}
                    {agendamentoData && situacaoAgendamento && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${
                          situacaoAgendamento === "atrasado" ||
                          situacaoAgendamento === "hoje"
                            ? "border-[#E30613]/30 bg-[#E30613]/20 text-[#E30613]"
                            : situacaoAgendamento === "atencao"
                            ? "border-yellow-500/30 bg-yellow-500/20 text-yellow-400"
                            : "border-emerald-500/30 bg-emerald-500/20 text-emerald-400"
                        }`}
                        title={`Agendamento: ${formatarDiaLongo(agendamentoData)}`}
                      >
                        <Calendar className="h-3 w-3" />
                        {situacaoAgendamento === "atrasado"
                          ? "Atrasado"
                          : situacaoAgendamento === "hoje"
                          ? "Hoje"
                          : formatarDia(agendamentoData)}
                      </span>
                    )}

                    {/* Status */}
                    <span className={`rounded-full border px-2.5 py-1 text-xs font-medium ${getStatusColor(order.status)}`}>
                      {getStatusLabel(order.status)}
                    </span>

                    <Link
                      href={`/private/orcamento-os?orderId=${order.id}`}
                      onClick={(e) => e.stopPropagation()}
                      title="Gerar Orçamento / OS em PDF com este pedido"
                      className="flex items-center gap-1 rounded-lg bg-[#1B3A57]/60 px-2.5 py-1 text-xs font-medium text-sky-200 transition-colors hover:bg-[#1B3A57]"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span className="hidden md:inline">PDF</span>
                    </Link>

                    <button className="text-white/50 transition-transform">
                      {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {/* Expanded Content */}
                {isExpanded && (
                  <div className="border-t border-white/[0.06] p-4">
                    {/* Client Info */}
                    {order.cliente && (
                      <div className="mb-4 flex flex-wrap gap-4 rounded-lg bg-white/[0.02] p-3">
                        <div className="flex items-center gap-2 text-sm text-white/70">
                          <User className="h-4 w-4" />
                          {order.cliente.nome}
                        </div>
                        {order.cliente.telefone && (
                          <div className="flex items-center gap-2 text-sm text-white/70">
                            <Phone className="h-4 w-4" />
                            {order.cliente.telefone}
                          </div>
                        )}
                        {order.cliente.email && (
                          <div className="flex items-center gap-2 text-sm text-white/70">
                            <Mail className="h-4 w-4" />
                            {order.cliente.email}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Agendamento */}
                    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-white/[0.02] p-3">
                      <Calendar className="h-4 w-4 text-white/50" />
                      <span className="text-sm text-white/70">
                        {agendamentoData
                          ? `Agendamento: ${formatarDiaLongo(agendamentoData)}`
                          : "Sem agendamento"}
                      </span>
                      <button
                        onClick={() => abrirAgendamentoDialog(order)}
                        className="ml-auto rounded bg-white/[0.06] px-2 py-1 text-xs text-white/60 transition-colors hover:bg-white/[0.1] hover:text-white"
                      >
                        {agendamentoData ? "Editar" : "Agendar"}
                      </button>
                    </div>

                    {/* Reembolso (T8): remote-first, o saldo só muda após o MP */}
                    <div className="mb-4 flex items-center justify-between rounded-lg bg-white/[0.02] p-3">
                      <span className="text-sm text-white/60">
                        Pago: {formatCurrency(paymentSummary.totalPago)}
                        {paymentSummary.totalPendente > 0 &&
                          ` · Pendente: ${formatCurrency(paymentSummary.totalPendente)}`}
                      </span>
                      <RefundPaymentButton
                        targetType="order"
                        targetId={order.id}
                        maxAmount={paymentSummary.totalPago}
                        onRefunded={() => {
                          void fetchOrders();
                        }}
                      />
                    </div>

                    {/* Items */}
                    <div className="space-y-3">
                      {(order.items || [])
                        .filter(
                          (item) =>
                            typeFilter === "all" ||
                            typeFilter === "agendamento" ||
                            item.item_type === typeFilter
                        )
                        .filter((item) => {
                          if (item.item_type !== "servico") return true;
                          const hasSO =
                            !!item.partner_id ||
                            !!item.service_order_id ||
                            (order.service_orders || []).some(
                              (so) => (so as { order_item_id?: number }).order_item_id === item.id
                            );
                          return !hasSO;
                        })
                        .map((item) => {
                        const itemTotal = (item.price || 0) * item.quantity;
                        const itemPaid = item.amount_paid || 0;
                        const itemSO = item.service_order_id
                          ? (order.service_orders || []).find((so) => so.id === item.service_order_id)
                          : undefined;
                        // Completed: order_item marked concluido OR OS completed
                        const isCompleted =
                          (item.status === "concluido" && item.item_type === "servico") ||
                          (itemSO && itemSO.status === "completed");
                        // Payment status: use OS payment_status for items with OS, else order_item
                        // (OS usa 'paid'/'partial' em inglês; item usa 'pago'/'pago_parcial')
                        const paymentStatus = itemSO ? itemSO.payment_status : item.payment_status;
                        const isPaid = isPaymentStatusPaid(paymentStatus);
                        const isPartial = isPaymentStatusPartial(paymentStatus);
                        const inPartnerFlow = !!(item.partner_id || item.service_order_id);
                        const partnerSoLabel = itemSO
                          ? { offered: "Ofertado", accepted: "Aceito", in_progress: "Em andamento", completed: "Concluído", pending: "Aguardando", expired: "Expirado", cancelled: "Cancelado" }[itemSO.status] || itemSO.status
                          : "Com Parceiro";
                        // Evaluation: show if OS completed, has rating_token, not yet rated
                        const canRate =
                          item.item_type === "servico" &&
                          itemSO &&
                          itemSO.status === "completed" &&
                          itemSO.rating_token &&
                          !itemSO.rated_at;

                        return (
                          <div
                            key={item.id}
                            className={`rounded-lg border-l-4 bg-white/[0.02] p-3 ${getItemBorderColor(item)}`}
                          >
                            <div className="flex items-start justify-between">
                              <div className="flex items-start gap-3">
                                <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${
                                  item.item_type === "servico"
                                    ? item.service_type === "inverter" ? "bg-[#8B5CF6]/20" : "bg-[#E30613]/20"
                                    : "bg-[#C9A84C]/20"
                                }`}>
                                  {item.item_type === "servico" ? (
                                    <Wrench className={`h-4 w-4 ${
                                      item.service_type === "inverter" ? "text-[#8B5CF6]" : "text-[#E30613]"
                                    }`} />
                                  ) : (
                                    <Package className="h-4 w-4 text-[#C9A84C]" />
                                  )}
                                </div>
                                <div>
                                  <p className="font-medium text-white">{item.item_name}</p>
                                  <div className="flex flex-wrap items-center gap-2 text-xs text-white/50">
                                    <span>
                                      {item.item_type === "servico"
                                        ? item.service_type === "inverter" ? "Inverter" : "Convencional"
                                        : item.product_condition || "Produto"}
                                    </span>
                                    <span>x{item.quantity}</span>
                                    <span className="text-white">
                                      {item.price ? formatCurrency(itemTotal) : "Preço a definir"}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 flex-wrap">
                                {/* Item com parceiro: só um status */}
                                {inPartnerFlow ? (
                                  <span
                                    className="inline-flex h-6 items-center gap-1 rounded-full bg-[#8B5CF6]/20 px-2 text-[10px] font-bold text-[#8B5CF6]"
                                    title={itemSO ? `OS do parceiro: ${partnerSoLabel}` : "Serviço com parceiro"}
                                  >
                                    <Building2 className="h-3 w-3" />
                                    {partnerSoLabel}
                                  </span>
                                ) : (
                                  <>
                                <Select
                                  value={item.status || "pendente"}
                                  onValueChange={(value) => updateItemStatus(item, value)}
                                >
                                  <SelectTrigger
                                    className="h-6 w-auto min-w-[90px] rounded-full border-0 px-2 py-0 text-[10px] font-bold"
                                    style={{
                                      backgroundColor: `${getStatusColor(item.status || "pendente").split(" ")[0].replace("bg-", "").replace("/20", "")}20`,
                                      color: getStatusColor(item.status || "pendente").split(" ")[1].replace("text-", ""),
                                    }}
                                  >
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent className="bg-[#1a1a1a] border-white/10">
                                    <SelectItem value="pendente" className="text-white text-xs">Pendente</SelectItem>
                                    <SelectItem value="orcamento_enviado" className="text-white text-xs">Orçamento Enviado</SelectItem>
                                    <SelectItem value="em_andamento" className="text-white text-xs">Em Andamento</SelectItem>
                                    <SelectItem value="pronto" className="text-white text-xs">Pronto</SelectItem>
                                    <SelectItem value="entregue" className="text-white text-xs">Entregue</SelectItem>
                                    <SelectItem value="concluido" className="text-white text-xs">Concluído</SelectItem>
                                    <SelectItem value="cancelado" className="text-white text-xs text-red-400">Cancelado</SelectItem>
                                  </SelectContent>
                                </Select>

                                {/* Payment Status */}
                                {isPaid ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-green-500/20 px-2 py-0.5 text-xs text-green-400">
                                    <CheckCircle className="h-3 w-3" />
                                    Pago
                                  </span>
                                ) : isPartial ? (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/20 px-2 py-0.5 text-xs text-orange-400">
                                    Pago {formatCurrency(itemPaid)} | Falta {formatCurrency(itemTotal - itemPaid)}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-yellow-500/20 px-2 py-0.5 text-xs text-yellow-400">
                                    <Clock className="h-3 w-3" />
                                    Pendente
                                  </span>
                                )}

                                {/* Actions */}
                                {item.item_type === "servico" && !isCompleted && (
                                  <button
                                    onClick={() => openCompleteServiceDialog(order, item)}
                                    className="rounded bg-blue-500/20 px-2 py-1 text-xs text-blue-400 hover:bg-blue-500/30"
                                  >
                                    {item.price ? "Editar Dados" : "Incluir Dados"}
                                  </button>
                                )}
                                {item.item_type === "servico" && isCompleted && (
                                  <>
                                    <button
                                      onClick={() => openCompleteServiceDialog(order, item)}
                                      className="rounded bg-blue-500/20 px-2 py-1 text-xs text-blue-400 hover:bg-blue-500/30"
                                    >
                                      Editar
                                    </button>
                                    {canRate && itemSO && (
                                      <a
                                        href={`/avaliar/${itemSO.rating_token}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="rounded bg-emerald-500/20 px-2 py-1 text-xs text-emerald-400 hover:bg-emerald-500/30 flex items-center gap-1"
                                        title="Enviar link de avaliação ao cliente"
                                      >
                                        <Star className="h-3 w-3 fill-current" />
                                        Avaliar
                                      </a>
                                    )}
                                  </>
                                )}
                                {item.item_type === "produto" && !isCompleted && (
                                  <button
                                    onClick={() => openCompleteServiceDialog(order, item)}
                                    className="rounded bg-blue-500/20 px-2 py-1 text-xs text-blue-400 hover:bg-blue-500/30"
                                  >
                                    {item.price ? "Editar Dados" : "Incluir Dados"}
                                  </button>
                                )}
                                {item.item_type === "produto" && isCompleted && (
                                  <button
                                    onClick={() => openCompleteServiceDialog(order, item)}
                                    className="rounded bg-blue-500/20 px-2 py-1 text-xs text-blue-400 hover:bg-blue-500/30"
                                  >
                                    Editar
                                  </button>
                                )}
                                {!isPaid && item.price && (
                                  <button
                                    onClick={() => openPaymentDialog(order, item)}
                                    className="rounded bg-[#C9A84C]/20 px-2 py-1 text-xs text-[#C9A84C] hover:bg-[#C9A84C]/30"
                                  >
                                    Pagamento
                                  </button>
                                )}
                                {/* Modo corrida: passar item de serviço para parceiro */}
                                {item.item_type === "servico" &&
                                  !item.partner_id &&
                                  !isCompleted &&
                                  item.price != null &&
                                  item.price > 0 && !itemSO && (
                                    <button
                                      onClick={() => {
                                        setOfferContext({
                                          orderId: order.id,
                                          itemId: item.id,
                                          clientName: order.cliente?.nome || "Cliente",
                                          clientPhone: order.cliente?.telefone || null,
                                          address: order.notes || null,
                                          total: item.price || 0,
                                          category: mapServiceToPartnerCategory(item.item_name),
                                        });
                                        setOfferDialogOpen(true);
                                      }}
                                      className="rounded bg-[#8B5CF6]/20 px-2 py-1 text-xs text-[#8B5CF6] hover:bg-[#8B5CF6]/30"
                                      title="Ofertar este serviço aos parceiros da categoria"
                                    >
                                      Passar p/ Parceiro
                                    </button>
                                  )}
                                {/* Botão: Ver/Editar Equipe (se há OS) */}
                                {itemSO && (
                                  <button
                                    onClick={() => {
                                      setTeamSO(itemSO);
                                      setTeamDialogOpen(true);
                                    }}
                                    className="rounded bg-purple-500/20 px-2 py-1 text-xs text-purple-400 hover:bg-purple-500/30"
                                    title="Ver/Editar Equipe e Valores"
                                  >
                                    Equipe
                                  </button>
                                )}
                                {/* Editar oferta existente (status offered) */}
                                {itemSO && itemSO.status === "offered" && (
                                  <button
                                    onClick={() => {
                                      setOfferContext({
                                        orderId: order.id,
                                        itemId: item.id,
                                        clientName: order.cliente?.nome || "Cliente",
                                        clientPhone: order.cliente?.telefone || null,
                                        address: order.notes || null,
                                        total: item.price || 0,
                                        category: itemSO.category ?? undefined,
                                        mode: "edit",
                                        serviceOrderId: itemSO.id,
                                        initialData: {
                                          status: itemSO.status,
                                          category: itemSO.category ?? "",
                                          commission_percentage: itemSO.commission_percentage ?? 30,
                                          offer_expires_at: itemSO.offer_expires_at ?? null,
                                          offered_to: itemSO.offered_to ?? null,
                                          os_type: itemSO.os_type ?? "ar_consertos",
                                          accepted_by: itemSO.accepted_by ?? null,
                                        },
                                      });
                                      setOfferDialogOpen(true);
                                    }}
                                    className="rounded bg-[#C9A84C]/20 px-2 py-1 text-xs text-[#C9A84C] hover:bg-[#C9A84C]/30"
                                    title="Editar oferta existente"
                                  >
                                    Editar oferta
                                  </button>
                                )}
                                {/* O.S. individual */}
                                <button
                                  onClick={() => handlePrintItemOS(order, item)}
                                  className="rounded bg-white/[0.06] px-2 py-1 text-xs text-white/60 hover:bg-white/[0.1] hover:text-white"
                                  title="Gerar O.S. deste item"
                                >
                                  📄 O.S.
                                </button>
                                  </>
                                )}
                                {isCompleted && (
                                  <span className="text-xs text-green-400">
                                    Garantia até {format(new Date(item.warranty_expires_at!), "dd/MM/yyyy")}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Service Photos */}
                            {item.item_type === "servico" && item.product_images && item.product_images.length > 0 && (
                              <div className="mt-2 flex gap-1.5">
                                {item.product_images.map((img, idx) => (
                                  <img
                                    key={idx}
                                    src={img}
                                    alt={`Foto ${idx + 1}`}
                                    className="h-14 w-14 rounded-lg object-cover border border-white/10"
                                  />
                                ))}
                              </div>
                            )}

                            {/* Payment History */}
                            {item.payments && item.payments.length > 0 && (
                              <div className="mt-2 space-y-1 border-t border-white/[0.04] pt-2">
                                {item.payments.map((p, i) => (
                                  <div key={i} className="flex items-center gap-2 text-xs text-white/50">
                                    <DollarSign className="h-3 w-3" />
                                    <span>{formatCurrency(p.amount)}</span>
                                    <span className="capitalize">{p.method}</span>
                                    <span>{format(new Date(p.date), "dd/MM HH:mm")}</span>
                                    {p.note && <span className="text-white/30">({p.note})</span>}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>


                    {/* Order Actions */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-4">
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Status Change */}
                        <Select
                          value={order.status || "pendente"}
                          onValueChange={(value) => updateOrderStatus(order.id, value, sendEmailMap[order.id] ?? false)}
                        >
                          <SelectTrigger className={`w-36 rounded-lg border-0 text-xs font-medium ${getStatusColor(order.status)}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="bg-[#1a1a1a] border-white/10">
                            <SelectItem value="pendente" className="text-white">Pendente</SelectItem>
                            <SelectItem value="orcamento_enviado" className="text-white">Orçamento Enviado</SelectItem>
                            <SelectItem value="em_andamento" className="text-white">Em Andamento</SelectItem>
                            <SelectItem value="pronto" className="text-white">Pronto</SelectItem>
                            <SelectItem value="entregue" className="text-white">Entregue</SelectItem>
                            <SelectItem value="concluido" className="text-white">Concluído</SelectItem>
                            <SelectItem value="cancelado" className="text-white text-red-400">Cancelado</SelectItem>
                          </SelectContent>
                        </Select>

                        {/* Send email checkbox */}
                        <label className="flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={sendEmailMap[order.id] ?? false}
                            onChange={(e) => setSendEmailMap((prev) => ({ ...prev, [order.id]: e.target.checked }))}
                            className="h-3.5 w-3.5 rounded border-white/20 bg-white/[0.05] text-[#8B5CF6] accent-[#8B5CF6]"
                          />
                          <Mail className="h-3.5 w-3.5 text-white/40" />
                          <span className="text-xs text-white/40">Enviar email</span>
                        </label>
                      </div>

                      <div className="flex gap-2">
                        {(() => {
                          const pendingServices = (order.items || []).filter(
                            (i) => i.item_type === "servico" && !i.completed_at
                          );
                          const allWithPartner =
                            pendingServices.length > 0 &&
                            pendingServices.every((i) => i.partner_id || i.service_order_id);
                          if (allWithPartner) return null;
                          return (
                            <button
                              onClick={() => openAssignPartnerDialog(order)}
                              className="flex items-center gap-1 rounded-lg bg-[#8B5CF6]/10 px-3 py-2 text-sm text-[#8B5CF6] hover:bg-[#8B5CF6]/20"
                            >
                              <Building2 className="h-4 w-4" />
                              <span className="hidden sm:inline">Atribuir Parceiro</span>
                            </button>
                          );
                        })()}
                        <button
                          onClick={() => handlePrintOS(order)}
                          className="flex items-center gap-1 rounded-lg bg-green-500/10 px-3 py-2 text-sm text-green-400 hover:bg-green-500/20"
                        >
                          <Printer className="h-4 w-4" />
                          <span className="hidden sm:inline">O.S. Geral</span>
                        </button>
                        <Link
                          href={`/private/orcamento-os?orderId=${order.id}`}
                          className="flex items-center gap-1 rounded-lg bg-[#1B3A57]/40 px-3 py-2 text-sm text-sky-300 hover:bg-[#1B3A57]/60"
                        >
                          <FileText className="h-4 w-4" />
                          <span className="hidden sm:inline">Orçamento PDF</span>
                        </Link>
                        <button
                          onClick={() => openDeleteOrderDialog(order)}
                          className="flex items-center gap-1 rounded-lg bg-[#E30613]/10 px-3 py-2 text-sm text-[#E30613] hover:bg-[#E30613]/20"
                        >
                          <Trash2 className="h-4 w-4" />
                          <span className="hidden sm:inline">Remover</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Pagination Controls */}
        {!loading && filteredOrders.length > 0 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-[#0f0f0f] p-4">
            <p className="text-xs text-white/50">
              Mostrando <span className="font-medium text-white">{((validCurrentPage - 1) * ITEMS_PER_PAGE) + 1}</span> a{" "}
              <span className="font-medium text-white">{Math.min(validCurrentPage * ITEMS_PER_PAGE, filteredOrders.length)}</span> de{" "}
              <span className="font-medium text-white">{filteredOrders.length}</span> pedidos
            </p>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setCurrentPage((p) => Math.max(p - 1, 1));
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                disabled={validCurrentPage <= 1}
                className="h-8 border-white/10 bg-white/[0.02] text-xs text-white hover:bg-white/[0.06] disabled:opacity-30 disabled:pointer-events-none"
              >
                <ChevronLeft className="mr-1 h-3.5 w-3.5" />
                Anterior
              </Button>

              <div className="flex items-center gap-1 px-2 text-xs text-white/70">
                <span>Página</span>
                <span className="font-semibold text-white">{validCurrentPage}</span>
                <span>de</span>
                <span className="font-semibold text-white">{totalPages}</span>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setCurrentPage((p) => Math.min(p + 1, totalPages));
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                disabled={validCurrentPage >= totalPages}
                className="h-8 border-white/10 bg-white/[0.02] text-xs text-white hover:bg-white/[0.06] disabled:opacity-30 disabled:pointer-events-none"
              >
                Próximo
                <ChevronRight className="ml-1 h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Assign Partner Dialog */}
      <Dialog open={assignPartnerDialogOpen} onOpenChange={setAssignPartnerDialogOpen}>
        <DialogContent className="max-w-md border-white/[0.06] bg-[#0f0f0f]">
          <DialogHeader>
            <DialogTitle className="text-white">Atribuir Parceiro</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <p className="text-sm text-white/60">
              Sem selecionar ninguém, a oferta vai para <strong className="text-white">todos os parceiros da categoria</strong> (corrida quem aceitar primeiro leva).
              Pesquise o nome para atribuir a um específico.
            </p>

            {assignCategory && (
              <div className="flex items-center gap-2 rounded-lg bg-[#C9A84C]/10 px-3 py-2 text-xs text-[#C9A84C]">
                <span className="font-medium">Serviço:</span> {assignCategory}
                <span className="text-white/40">(parceiros da categoria)</span>
              </div>
            )}

            <div className="relative space-y-2">
              <Label className="text-white/70">Empresa Parceira *</Label>
              {showPartnerList && (
                <button
                  type="button"
                  aria-label="Fechar lista"
                  className="fixed inset-0 z-30 cursor-default"
                  onClick={() => setShowPartnerList(false)}
                />
              )}
              <Input
                value={showPartnerList ? partnerSearch : partners.find((p) => p.id === selectedPartnerId)?.full_name || ""}
                onChange={(e) => {
                  setPartnerSearch(e.target.value);
                  setSelectedPartnerId("");
                  setShowPartnerList(true);
                }}
                onFocus={() => setShowPartnerList(true)}
                placeholder="(opcional) Pesquise o nome para atribuir a um parceiro específico..."
                className="relative z-10 border-white/10 bg-[#1a1a1a] text-white"
              />
              {showPartnerList &&
                (() => {
                  const q = partnerSearch.toLowerCase();
                  const categoryPartners = assignCategory
                    ? partners.filter((p) => (p.categories || []).includes(assignCategory))
                    : partners;
                  const visible = categoryPartners.filter(
                    (p) => !q || p.full_name.toLowerCase().includes(q)
                  );
                  return (
                    <div className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-white/10 bg-[#1a1a1a] shadow-xl">
                      {visible.length === 0 ? (
                        <p className="px-4 py-3 text-sm text-white/40">
                          {partners.length === 0
                            ? "Nenhum parceiro ativo. Cadastre em /private/parceiros."
                            : `Nenhum parceiro da categoria "${assignCategory}" para "${partnerSearch}".`}
                        </p>
                      ) : (
                        visible.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => {
                              setSelectedPartnerId(p.id);
                              setPartnerSearch(p.full_name);
                              setShowPartnerList(false);
                            }}
                            className={`block w-full px-4 py-2.5 text-left text-sm transition-colors hover:bg-white/[0.06] ${
                              selectedPartnerId === p.id ? "bg-[#C9A84C]/10 text-[#C9A84C]" : "text-white"
                            }`}
                          >
                            {p.full_name}
                            <span className="ml-2 text-[10px] text-white/30">
                              {(p.categories || []).join(", ")}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  );
                })()}
            </div>

            {partners.length === 0 && (
              <div className="rounded-lg bg-[#F59E0B]/10 p-3 text-sm text-[#F59E0B]">
                Nenhum parceiro ativo encontrado. Cadastre um parceiro primeiro em{" "}
                <a href="/private/parceiros" className="underline">
                  /private/parceiros
                </a>.
              </div>
            )}
          </div>

          <DialogFooter className="flex-wrap gap-2">
            <Button
              variant="ghost"
              onClick={() => setAssignPartnerDialogOpen(false)}
              className="text-white/60 hover:text-white"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleAssignPartner}
              disabled={assigningPartner}
              className="bg-[#8B5CF6] hover:bg-[#8B5CF6]/90"
            >
              {assigningPartner
                ? "Enviando..."
                : selectedPartnerId
                  ? "Atribuir e Criar OS"
                  : "Ofertar p/ Categoria"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* SO Payment Dialog Unificado */}
      {selectedSO && (
        <ServicePaymentDialog
          open={soPaymentDialogOpen}
          onOpenChange={setSOPaymentDialogOpen}
          serviceOrderId={selectedSO.id}
          serviceName="Ordem de Serviço"
          clientName={selectedSO.client_name}
          remainingAmount={Math.max(0, (Number(selectedSO.total) || 0) - (Number(selectedSO.amount_paid) || 0))}
          totalAmount={Number(selectedSO.total) || 0}
          isOffer={Boolean(selectedSO.order_id || (selectedSO.commission_percentage && Number(selectedSO.commission_percentage) > 0))}
          platformFeePct={4.49}
          mode="admin"
          clientHasAccount={Boolean(selectedSO.order_id)}
          onPaid={() => {
            fetchOrders();
          }}
          fetchPaid={async () => {
            const { data } = await supabase
              .from("service_orders")
              .select("amount_paid")
              .eq("id", selectedSO.id)
              .maybeSingle();
            return Number(data?.amount_paid || 0);
          }}
        />
      )}

      {/* New Order Dialog */}
      <Dialog open={newOrderDialogOpen} onOpenChange={setNewOrderDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="text-white">Novo Pedido</DialogTitle>
            <DialogDescription className="text-white/60">
              Crie um novo pedido para um cliente
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            {/* Client Selection */}
            <div className="space-y-3">
              <Label className="text-white/70">Cliente</Label>

              {!showNewClientForm ? (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
                    <Input
                      value={clientSearch}
                      onChange={(e) => setClientSearch(e.target.value)}
                      placeholder="Buscar cliente existente..."
                      className="rounded-xl border-white/10 bg-white/[0.02] pl-10 text-white"
                    />
                  </div>

                  {clientSearch && filteredClientes.length > 0 && (
                    <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-white/[0.06] p-2">
                      {filteredClientes.slice(0, 5).map((c) => (
                        <button
                          key={`cli-${c.id}`}
                          onClick={() => {
                            setSelectedCliente(c);
                            setClientSearch("");
                          }}
                          className={`w-full rounded-lg p-2 text-left transition-colors ${
                            selectedCliente?.id === c.id
                              ? "bg-[#E30613]/20 border border-[#E30613]/30"
                              : "hover:bg-white/[0.04]"
                          }`}
                        >
                          <p className="text-sm text-white">{c.nome}</p>
                          <p className="text-xs text-white/50">{c.telefone || c.email}</p>
                        </button>
                      ))}
                    </div>
                  )}

                  {clientSearch && filteredProfiles.length > 0 && (
                    <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-white/[0.06] p-2">
                      <p className="px-2 py-1 text-[10px] text-white/30 uppercase">Perfis cadastrados</p>
                      {filteredProfiles.slice(0, 5).map((p) => {
                        const hasCliente = clientes.some((c) => c.user_id === p.id);
                        return (
                          <button
                            key={`prof-${p.id}`}
                            onClick={() => selectProfileAsClient(p)}
                            className="flex w-full items-center justify-between rounded-lg p-2 text-left transition-colors hover:bg-white/[0.04]"
                          >
                            <div>
                              <p className="text-sm text-white">{p.full_name}</p>
                              <p className="text-xs text-white/50">{p.phone}</p>
                            </div>
                            {hasCliente ? (
                              <span className="text-[10px] text-green-400">Vinculado</span>
                            ) : (
                              <span className="text-[10px] text-[#C9A84C]">Criar cliente</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {selectedCliente && (
                    <div className="flex items-center justify-between rounded-lg bg-[#E30613]/10 p-3">
                      <div className="flex items-center gap-2">
                        <User className="h-4 w-4 text-[#E30613]" />
                        <span className="text-white">{selectedCliente.nome}</span>
                      </div>
                      <button
                        onClick={() => setSelectedCliente(null)}
                        className="text-white/50 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  <button
                    onClick={() => setShowNewClientForm(true)}
                    className="w-full rounded-lg border border-dashed border-white/20 py-2 text-sm text-white/50 hover:border-white/40 hover:text-white"
                  >
                    + Cadastrar novo cliente
                  </button>
                </div>
              ) : (
                <div className="space-y-3 rounded-lg border border-white/[0.06] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-white/70">Novo Cliente</span>
                    <button
                      onClick={() => {
                        setShowNewClientForm(false);
                        setNewClientForm({ nome: "", telefone: "", email: "" });
                      }}
                      className="text-white/50 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <Input
                    value={newClientForm.nome}
                    onChange={(e) => setNewClientForm({ ...newClientForm, nome: e.target.value })}
                    placeholder="Nome *"
                    className="rounded-xl border-white/10 bg-white/[0.02] text-white"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={newClientForm.telefone}
                      onChange={(e) => setNewClientForm({ ...newClientForm, telefone: e.target.value })}
                      placeholder="Telefone"
                      className="rounded-xl border-white/10 bg-white/[0.02] text-white"
                    />
                    <Input
                      value={newClientForm.email}
                      onChange={(e) => setNewClientForm({ ...newClientForm, email: e.target.value })}
                      placeholder="Email"
                      className="rounded-xl border-white/10 bg-white/[0.02] text-white"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Add Services */}
            <div className="space-y-3">
              <Label className="text-white/70">Serviços</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
                <Input
                  value={serviceSearch}
                  onChange={(e) => setServiceSearch(e.target.value)}
                  placeholder="Buscar ou digitar serviço..."
                  className="rounded-xl border-white/10 bg-white/[0.02] pl-10 text-white"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && serviceSearch.trim()) {
                      e.preventDefault();
                      parseItemsInput(serviceSearch, "servico");
                      setServiceSearch("");
                    }
                  }}
                />
              </div>

              {serviceSearch && filteredServices.length > 0 && (
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-white/[0.06] p-2">
                  {filteredServices.slice(0, 5).map((s) => (
                    <button
                      key={s.id}
                      onClick={() => { addServiceToOrder(s); setServiceSearch(""); }}
                      className="flex w-full items-center justify-between rounded-lg p-2 transition-colors hover:bg-white/[0.04]"
                    >
                      <div className="text-left">
                        <p className="text-sm text-white">{s.name}</p>
                        <p className="text-xs text-white/50">{s.category}</p>
                      </div>
                      <span className={`rounded px-2 py-0.5 text-xs ${
                        s.type === "inverter" ? "bg-[#8B5CF6]/20 text-[#8B5CF6]" : "bg-[#E30613]/20 text-[#E30613]"
                      }`}>
                        {s.type}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Add Products */}
            <div className="space-y-3">
              <Label className="text-white/70">Produtos</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
                <Input
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Buscar produto..."
                  className="rounded-xl border-white/10 bg-white/[0.02] pl-10 text-white"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && productSearch.trim()) {
                      e.preventDefault();
                      parseItemsInput(productSearch, "produto");
                      setProductSearch("");
                    }
                  }}
                />
              </div>

              {productSearch && filteredProducts.length > 0 && (
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-white/[0.06] p-2">
                  {filteredProducts.slice(0, 5).map((p) => (
                    <button
                      key={p.id}
                      onClick={() => { addProductToOrder(p); setProductSearch(""); }}
                      disabled={p.stock <= 0}
                      className="flex w-full items-center justify-between rounded-lg p-2 transition-colors hover:bg-white/[0.04] disabled:opacity-50"
                    >
                      <div className="text-left">
                        <p className="text-sm text-white">{p.name}</p>
                        <p className="text-xs text-white/50">{formatCurrency(p.price)}</p>
                      </div>
                      <span className={`rounded px-2 py-0.5 text-xs ${
                        p.stock <= 0 ? "bg-red-500/20 text-red-400" :
                        p.stock < 3 ? "bg-yellow-500/20 text-yellow-400" :
                        "bg-green-500/20 text-green-400"
                      }`}>
                        {p.stock} un.
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Order Items */}
            {orderItems.length > 0 && (
              <div className="space-y-2">
                <Label className="text-white/70">Itens do Pedido</Label>
                <div className="space-y-2">
                  {orderItems.map((item, index) => (
                    <div
                      key={`${item.type}-${item.id}`}
                      className={`flex items-center justify-between rounded-lg border-l-4 bg-white/[0.02] p-3 ${
                        item.type === "produto" ? "border-l-[#C9A84C]" :
                        item.serviceType === "inverter" ? "border-l-[#8B5CF6]" : "border-l-[#E30613]"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        {item.type === "servico" ? (
                          <Wrench className={`h-4 w-4 ${
                            item.serviceType === "inverter" ? "text-[#8B5CF6]" : "text-[#E30613]"
                          }`} />
                        ) : (
                          <Package className="h-4 w-4 text-[#C9A84C]" />
                        )}
                        <div>
                          <p className="text-sm text-white">{item.name}</p>
                          <p className="text-xs text-white/50">
                            {item.type === "servico" ? item.serviceType : "Produto"} x {item.quantity}
                            {item.price && ` = ${formatCurrency(item.price * item.quantity)}`}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => updateItemQuantity(index, item.quantity - 1)}
                            disabled={item.quantity <= 1}
                            className="h-6 w-6 rounded bg-white/[0.04] text-white/50 disabled:opacity-30"
                          >
                            -
                          </button>
                          <span className="w-8 text-center text-sm text-white">{item.quantity}</span>
                          <button
                            onClick={() => updateItemQuantity(index, item.quantity + 1)}
                            disabled={item.type === "produto" && item.productStock !== undefined && item.quantity >= item.productStock}
                            className="h-6 w-6 rounded bg-white/[0.04] text-white/50 disabled:opacity-30"
                          >
                            +
                          </button>
                        </div>
                        <button
                          onClick={() => removeOrderItem(index)}
                          className="h-6 w-6 rounded bg-[#E30613]/20 text-[#E30613]"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Payment Method */}
            <div className="space-y-2">
              <Label className="text-white/70">Método de Pagamento</Label>
              <Select value={orderPaymentMethod || undefined} onValueChange={setOrderPaymentMethod}>
                <SelectTrigger className="rounded-xl border-white/10 bg-white/[0.02] text-white">
                  <SelectValue placeholder="Selecione (opcional)" />
                </SelectTrigger>
                <SelectContent className="bg-[#1a1a1a] border-white/10">
                  <SelectItem value="dinheiro" className="text-white">
                    <div className="flex items-center gap-2">
                      <Banknote className="h-4 w-4" /> Dinheiro
                    </div>
                  </SelectItem>
                  <SelectItem value="pix" className="text-white">
                    <div className="flex items-center gap-2">
                      <QrCode className="h-4 w-4" /> PIX
                    </div>
                  </SelectItem>
                  <SelectItem value="cartao" className="text-white">
                    <div className="flex items-center gap-2">
                      <CreditCard className="h-4 w-4" /> Cartão
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Notes */}
            <div className="space-y-2">
              <Label className="text-white/70">Observações</Label>
              <Textarea
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Observações do pedido..."
                className="rounded-xl border-white/10 bg-white/[0.02] text-white"
              />
            </div>

            {/* Scheduled Date */}
            <div className="space-y-2">
              <Label className="text-white/70">Data de Início</Label>
              <Input
                type="date"
                value={orderScheduledDate}
                onChange={(e) => {
                  setOrderScheduledDate(e.target.value);
                  // Sem data não existe agendamento desliga a marcação junto
                  if (!e.target.value) setAgendamentoMarcado(false);
                }}
                className="rounded-xl border-white/10 bg-white/[0.02] text-white"
              />

              <label className="flex cursor-pointer items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  checked={agendamentoMarcado}
                  disabled={!orderScheduledDate}
                  onChange={(e) => setAgendamentoMarcado(e.target.checked)}
                  className="h-4 w-4 accent-[#E30613]"
                />
                <span className="text-sm text-white/70">
                  É um agendamento (visita marcada)
                </span>
              </label>

              <p className="text-xs text-white/40">
                Só pedidos com essa marcação entram no filtro &quot;Agendamento&quot; e
                geram lembrete 7 dias antes. Desligado, a Data de Início continua
                funcionando como sempre.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setNewOrderDialogOpen(false);
                resetNewOrderForm();
              }}
              className="rounded-xl border-white/10 text-white/70"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleCreateOrder}
              disabled={saving}
              className="rounded-xl bg-[#E30613] text-white hover:bg-[#E30613]/90"
            >
              {saving ? "Criando..." : "Criar Pedido"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Agendamento Dialog */}
      <Dialog open={agendamentoDialogOpen} onOpenChange={setAgendamentoDialogOpen}>
        <DialogContent className="border-white/10 bg-[#0f0f0f] sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-white">Agendamento do pedido</DialogTitle>
            <DialogDescription className="text-white/50">
              Marque o pedido e escolha o dia. Desmarcado, ele fica só com a Data
              de Início e não gera lembrete.
            </DialogDescription>
          </DialogHeader>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3 transition-colors hover:border-white/20">
            <input
              type="checkbox"
              checked={agendamentoEditMarcado}
              onChange={(e) => setAgendamentoEditMarcado(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#E30613]"
            />
            <span className="text-sm text-white">
              <span className="block font-medium">É um agendamento</span>
              <span className="mt-0.5 block text-xs text-white/50">
                Entra no filtro &quot;Agendamento&quot;, mostra o selo de data e gera
                lembrete 7 dias antes.
              </span>
            </span>
          </label>

          <div className="space-y-2">
            <Label className="text-white/70">Data</Label>
            <Input
              type="date"
              value={agendamentoData}
              disabled={!agendamentoEditMarcado}
              onChange={(e) => setAgendamentoData(e.target.value)}
              className="rounded-xl border-white/10 bg-white/[0.02] text-white disabled:opacity-50"
            />
            <p className="text-xs text-white/40">
              Desmarcado, o pedido mantém a Data de Início de antes nada é apagado.
            </p>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setAgendamentoDialogOpen(false)}
              className="rounded-xl border-white/10 text-white/70"
            >
              Cancelar
            </Button>
            <Button
              onClick={salvarAgendamento}
              disabled={agendamentoSalvando}
              className="rounded-xl bg-[#E30613] text-white hover:bg-[#E30613]/90"
            >
              {agendamentoSalvando ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Payment Dialog cobrança real em qualquer item (sem OS):
          PIX (QR e confirmação automática), Aproximação/NFC, Cartão e Dinheiro */}
      {selectedOrder && selectedItem && (
        <ServicePaymentDialog
          open={paymentDialogOpen}
          onOpenChange={setPaymentDialogOpen}
          orderId={selectedOrder.id}
          orderItemId={selectedItem.id}
          itemType={selectedItem.item_type}
          serviceName={selectedItem.item_name}
          clientName={selectedOrder.cliente?.nome}
          remainingAmount={Math.max(
            0,
            (selectedItem.price || 0) * selectedItem.quantity - (selectedItem.amount_paid || 0)
          )}
          totalAmount={(selectedItem.price || 0) * selectedItem.quantity}
          mode="admin"
          onPaid={() => fetchOrders()}
          fetchPaid={() => fetchItemPaid(selectedItem.id)}
        />
      )}

      {/* Complete Service Dialog */}
      <Dialog open={completeServiceDialogOpen} onOpenChange={setCompleteServiceDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-white">
              {selectedItem?.item_type === "produto" ? "Dados do Produto" : (selectedItem?.completed_at ? "Editar Serviço" : "Dados do Serviço")}
            </DialogTitle>
            <DialogDescription className="text-white/60">
              {selectedItem?.item_type === "produto"
                ? "Preencha os detalhes do produto"
                : (selectedItem?.completed_at
                  ? "Atualize os dados deste serviço concluído"
                  : "Preencha os detalhes do serviço")}
            </DialogDescription>
          </DialogHeader>

          {selectedItem && (
            <div className="space-y-4">
              <div className={`rounded-lg p-3 ${selectedItem.item_type === "produto" ? "bg-[#C9A84C]/10" : "bg-[#E30613]/10"}`}>
                <p className="font-medium text-white">{selectedItem.item_name}</p>
                <p className="text-xs text-white/50">{selectedItem.item_type === "produto" ? "Produto" : `Serviço ${selectedItem.service_type}`}</p>
              </div>

              <div className="space-y-3">
                {/* Diagnóstico */}
                <div className="space-y-2">
                  <Label className="text-white/70">Diagnóstico *</Label>
                  <Textarea
                    value={serviceDiagnosis}
                    onChange={(e) => setServiceDiagnosis(e.target.value)}
                    placeholder="Descreva o diagnóstico do aparelho..."
                    className="rounded-xl border-white/10 bg-white/[0.02] text-white"
                    rows={3}
                  />
                </div>

                {/* Preço */}
                <div className="space-y-2">
                  <Label className="text-white/70">Preço do Serviço *</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={servicePrice}
                    onChange={(e) => setServicePrice(e.target.value)}
                    placeholder="0,00"
                    className="rounded-xl border-white/10 bg-white/[0.02] text-white"
                  />
                </div>

                {/* Fotos */}
                <div className="space-y-2">
                  <Label className="text-white/70">Fotos do Aparelho</Label>
                  <div className="flex flex-wrap gap-2">
                    {servicePhotos.map((photo, idx) => (
                      <div key={idx} className="relative h-20 w-20">
                        <img
                          src={photo}
                          alt={`Foto ${idx + 1}`}
                          className="h-full w-full rounded-lg object-cover border border-white/10"
                        />
                        <button
                          onClick={() => handleRemoveServicePhoto(idx)}
                          className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-white hover:bg-red-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                    {servicePhotos.length < 4 && (
                      <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-white/20 hover:border-white/40 transition-colors">
                        {uploadingPhoto ? (
                          <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                        ) : (
                          <>
                            <Camera className="h-5 w-5 text-white/40" />
                            <span className="mt-1 text-[9px] text-white/40">Foto</span>
                          </>
                        )}
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleUploadServicePhoto}
                          disabled={uploadingPhoto}
                        />
                      </label>
                    )}
                  </div>
                  <p className="text-[10px] text-white/30">Máximo 4 fotos</p>
                </div>

                {/* TESTE FINAL - só para serviços prontos/concluídos */}
                {selectedItem.item_type === "servico" && ["pronto", "concluido", "entregue"].includes(selectedItem.status || "pendente") && (
                <div className="rounded-lg bg-blue-500/10 p-3">
                  <h4 className="font-semibold text-white mb-3">TESTE FINAL</h4>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {[
                      { key: "equipamentoLigado", label: "Equipamento ligado após reparo" },
                      { key: "funcaoPrincipal", label: "Função principal testada" },
                      { key: "funcoesSecundarias", label: "Funções secundárias testadas" },
                      { key: "pecasSubstituidas", label: "Peças substituídas testadas" },
                      { key: "funcionandoNormalmente", label: "Equipamento funcionando normalmente" },
                    ].map((item) => {
                      const key = item.key as keyof typeof testeFinal;
                      return (
                        <label key={item.key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={testeFinal[key]}
                            onChange={(e) => setTesteFinal(prev => ({ ...prev, [key]: e.target.checked }))}
                            className="h-4 w-4 rounded border-white/30 bg-white/[0.02] text-green-500 focus:ring-green-500"
                          />
                          <span className="text-xs text-white/80">{item.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                )}

                {/* ENTREGA DO EQUIPAMENTO - só para serviços prontos/concluídos */}
                {selectedItem.item_type === "servico" && ["pronto", "concluido", "entregue"].includes(selectedItem.status || "pendente") && (
                <div className="rounded-lg bg-green-500/10 p-3">
                  <h4 className="font-semibold text-white mb-3">ENTREGA DO EQUIPAMENTO</h4>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 mb-3">
                    {[
                      { key: "equipamentoEntregue", label: "Equipamento entregue" },
                      { key: "acessoriosConferidos", label: "Acessórios conferidos" },
                      { key: "equipamentoTestado", label: "Equipamento testado" },
                      { key: "pagamentoRegistrado", label: "Pagamento registrado" },
                      { key: "osEnviada", label: "O.S. enviada ao cliente" },
                      { key: "garantiaDisponibilizada", label: "Garantia disponibilizada" },
                    ].map((item) => {
                      const key = item.key as keyof typeof entregaEquipamento;
                      return (
                        <label key={item.key} className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={!!entregaEquipamento[key]}
                            onChange={(e) => setEntregaEquipamento(prev => ({ ...prev, [key]: e.target.checked }))}
                            className="h-4 w-4 rounded border-white/30 bg-white/[0.02] text-[#C9A84C] focus:ring-[#C9A84C]"
                          />
                          <span className="text-xs text-white/80">{item.label}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[10px] text-white/70">Data de entrega</Label>
                      <input
                        type="date"
                        value={entregaEquipamento.dataEntrega}
                        onChange={(e) => setEntregaEquipamento(prev => ({ ...prev, dataEntrega: e.target.value }))}
                        className="w-full rounded-xl border-white/10 bg-white/[0.02] p-2 text-sm text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] text-white/70">Hora</Label>
                      <input
                        type="time"
                        value={entregaEquipamento.horaEntrega}
                        onChange={(e) => setEntregaEquipamento(prev => ({ ...prev, horaEntrega: e.target.value }))}
                        className="w-full rounded-xl border-white/10 bg-white/[0.02] p-2 text-sm text-white"
                      />
                    </div>
                  </div>
                </div>
                )}

                {!selectedItem.completed_at && selectedItem.item_type === "servico" && (
                  <div className="rounded-lg bg-blue-500/10 p-3">
                    <p className="text-xs text-blue-400">
                      Salve os dados primeiro. TESTE FINAL e ENTREGA aparecem quando o serviço estiver Pronto ou Concluído.
                    </p>
                  </div>
                )}
                {!selectedItem.completed_at && selectedItem.item_type === "produto" && (
                  <div className="rounded-lg bg-[#C9A84C]/10 p-3">
                    <p className="text-xs text-[#C9A84C]">
                      Preencha os dados do produto e clique em &quot;Salvar Dados&quot;.
                    </p>
                  </div>
                )}
                {selectedItem.completed_at && (
                  <div className="rounded-lg bg-green-500/10 p-3">
                    <p className="text-xs text-green-400">
                      Serviço já concluído. Edite os dados se necessário.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="outline"
              onClick={() => setCompleteServiceDialogOpen(false)}
              className="rounded-xl border-white/10 text-white/70"
            >
              Cancelar
            </Button>
            <Button
              onClick={handleSaveServiceDetails}
              className="rounded-xl bg-blue-600 text-white hover:bg-blue-600/90"
            >
              Salvar Dados
            </Button>
            {!selectedItem?.completed_at && (
              <Button
                onClick={handleCompleteService}
                className="rounded-xl bg-green-500 text-white hover:bg-green-500/90"
              >
                Concluir
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Order Confirmation */}
      <AlertDialog open={deleteOrderDialogOpen} onOpenChange={setDeleteOrderDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">Excluir Pedido</AlertDialogTitle>
            <AlertDialogDescription className="text-white/70">
              Tem certeza que deseja excluir este pedido? O estoque de produtos será restaurado. Esta ação não pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-xl border-white/10 text-white/70">
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteOrder}
              className="rounded-xl bg-[#E30613] text-white hover:bg-[#E30613]/90"
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Passar para Parceiro (modo corrida) */}
      {offerContext && (
        <PassarParaParceiroDialog
          open={offerDialogOpen}
          onOpenChange={setOfferDialogOpen}
          orderId={offerContext.orderId}
          orderItemId={offerContext.itemId}
          clientName={offerContext.clientName}
          clientPhone={offerContext.clientPhone}
          address={offerContext.address}
          total={offerContext.total}
          initialCategory={offerContext.category}
          onOfferCreated={fetchOrders}
          mode={offerContext.mode}
          serviceOrderId={offerContext.serviceOrderId}
          initialData={offerContext.initialData}
        />
      )}

      {/* Equipe e Valores (admin) */}
      {teamDialogOpen && teamSO && (
        <Dialog open={teamDialogOpen} onOpenChange={setTeamDialogOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Users className="h-5 w-5 text-[#C9A84C]" />
                Equipe e Valores Admin
              </DialogTitle>
            </DialogHeader>
            <EquipeValoresSection
              serviceOrderId={teamSO.id}
              mode="admin"
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
