"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Download,
  ExternalLink,
  ImagePlus,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  User,
  Wrench,
  Package,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import {
  downloadOrcamentoOSPDF,
  openOrcamentoOSPDFPreview,
  type OrcamentoOSData,
  type OrcamentoOSItem,
  type OrderTypeOption,
} from "@/lib/generateOrcamentoOSPDF";

const LOGO_STORAGE_KEY = "ar_consertos_orcamento_logo_v1";
const SETTINGS_STORAGE_KEY = "ar_consertos_orcamento_settings_v1";
const DEFAULT_LOGO = "/logo_ArConsertos.webp";

interface CatalogEntry {
  key: string;
  idLabel: string;
  name: string;
  price: number;
  kind: "produto" | "servico";
}

interface ClienteOption {
  id: string;
  nome: string;
  telefone: string | null;
  endereco: unknown;
}

interface OrderSummary {
  id: string;
  created_at: string;
  status: string;
  total: number;
  cliente_id: string | null;
  clientes?: { nome?: string; telefone?: string | null; endereco?: unknown } | { nome?: string; telefone?: string | null; endereco?: unknown }[] | null;
}

function formatAddress(addr: unknown): string {
  if (!addr) return "";
  if (typeof addr === "string") return addr;
  if (typeof addr === "object") {
    const a = addr as Record<string, string | undefined>;
    const parts = [a.rua || a.logradouro, a.numero, a.complemento, a.bairro, a.cidade, a.estado || a.uf].filter(Boolean);
    return parts.join(", ");
  }
  return "";
}

function todayBR(): string {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function formatBRL(value: number): string {
  return (Number.isFinite(value) ? value : 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function shortCode(raw: string | number | null | undefined): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^\d+$/.test(s)) return s.padStart(4, "0");
  return s.slice(0, 6).toUpperCase();
}

function OrcamentoOSContent() {
  const searchParams = useSearchParams();
  const orderIdParam = searchParams.get("orderId");

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Config / cabeçalho
  const [logoUrl, setLogoUrl] = useState<string>(DEFAULT_LOGO);
  const [companyName, setCompanyName] = useState("A.R CONSERTOS");
  const [companySubtitle, setCompanySubtitle] = useState("Assistência Técnica, Consertos e Vendas");
  const [responsibleLabel, setResponsibleLabel] = useState("A.R Consertos - Responsável");
  const [osNumber, setOsNumber] = useState("0001");
  const [date, setDate] = useState(todayBR());
  const [validityDays, setValidityDays] = useState(7);
  const [customAttention, setCustomAttention] = useState("");
  const [orderType, setOrderType] = useState<OrderTypeOption>("servico_venda");

  // Cliente
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientAddress, setClientAddress] = useState("");

  // Itens & totais
  const [items, setItems] = useState<OrcamentoOSItem[]>([]);
  const [discount, setDiscount] = useState<number>(0);
  const [minRows, setMinRows] = useState<number>(6);

  // Dados do sistema para busca
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [clientes, setClientes] = useState<ClienteOption[]>([]);
  const [recentOrders, setRecentOrders] = useState<OrderSummary[]>([]);

  // Buscas UI
  const [catalogSearch, setCatalogSearch] = useState("");
  const [clientSearch, setClientSearch] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [loadingOrder, setLoadingOrder] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Carrega logo e preferências salvas
  useEffect(() => {
    try {
      const savedLogo = localStorage.getItem(LOGO_STORAGE_KEY);
      if (savedLogo) setLogoUrl(savedLogo);

      const savedSettings = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (savedSettings) {
        const parsed = JSON.parse(savedSettings) as Partial<{
          companyName: string;
          companySubtitle: string;
          responsibleLabel: string;
          validityDays: number;
          minRows: number;
        }>;
        if (parsed.companyName) setCompanyName(parsed.companyName);
        if (parsed.companySubtitle) setCompanySubtitle(parsed.companySubtitle);
        if (parsed.responsibleLabel) setResponsibleLabel(parsed.responsibleLabel);
        if (typeof parsed.validityDays === "number") setValidityDays(parsed.validityDays);
        if (typeof parsed.minRows === "number") setMinRows(parsed.minRows);
      }
    } catch {
      /* ignora erros de storage */
    }
  }, []);

  // Persiste preferências de empresa
  useEffect(() => {
    try {
      localStorage.setItem(
        SETTINGS_STORAGE_KEY,
        JSON.stringify({ companyName, companySubtitle, responsibleLabel, validityDays, minRows })
      );
    } catch {
      /* ignora */
    }
  }, [companyName, companySubtitle, responsibleLabel, validityDays, minRows]);

  // Busca produtos, serviços, clientes e pedidos recentes
  useEffect(() => {
    let active = true;
    (async () => {
      const [prodRes, servRes, cliRes, ordRes] = await Promise.allSettled([
        supabase.from("products").select("id, name, price").order("name", { ascending: true }),
        supabase.from("services").select("id, service_id, name, price").order("name", { ascending: true }),
        supabase.from("clientes").select("id, nome, telefone, endereco").order("nome", { ascending: true }).limit(200),
        supabase
          .from("orders")
          .select("id, created_at, status, total, cliente_id, clientes(nome, telefone, endereco)")
          .order("created_at", { ascending: false })
          .limit(50),
      ]);

      if (!active) return;

      const entries: CatalogEntry[] = [];
      if (prodRes.status === "fulfilled" && Array.isArray(prodRes.value.data)) {
        for (const p of prodRes.value.data) {
          entries.push({
            key: `p-${p.id}`,
            idLabel: shortCode(p.id),
            name: String(p.name || "Produto"),
            price: Number(p.price) || 0,
            kind: "produto",
          });
        }
      }
      if (servRes.status === "fulfilled" && Array.isArray(servRes.value.data)) {
        for (const s of servRes.value.data) {
          entries.push({
            key: `s-${s.id}`,
            idLabel: shortCode(s.service_id || s.id),
            name: String(s.name || "Serviço"),
            price: Number(s.price) || 0,
            kind: "servico",
          });
        }
      }
      setCatalog(entries);

      if (cliRes.status === "fulfilled" && Array.isArray(cliRes.value.data)) {
        setClientes(cliRes.value.data as ClienteOption[]);
      }
      if (ordRes.status === "fulfilled" && Array.isArray(ordRes.value.data)) {
        setRecentOrders(ordRes.value.data as OrderSummary[]);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  // Carrega pedido completo do Supabase
  const loadOrderById = async (orderId: string) => {
    setLoadingOrder(true);
    try {
      const [{ data: order, error: orderErr }, { data: orderItems }] = await Promise.all([
        supabase
          .from("orders")
          .select("id, created_at, status, total, cliente_id, clientes(nome, telefone, endereco)")
          .eq("id", orderId)
          .single(),
        supabase
          .from("order_items")
          .select("id, item_type, item_id, item_name, price, quantity")
          .eq("order_id", orderId),
      ]);

      if (orderErr || !order) {
        toast.error("Pedido não encontrado.");
        return;
      }

      const cli = Array.isArray(order.clientes) ? order.clientes[0] : order.clientes;
      setOsNumber(String(order.id).slice(0, 6).toUpperCase());
      const d = new Date(order.created_at);
      setDate(
        `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`
      );
      setClientName(cli?.nome || "");
      setClientPhone(cli?.telefone || "");
      setClientAddress(formatAddress(cli?.endereco));

      const mapped: OrcamentoOSItem[] = (orderItems || []).map((it) => ({
        id: shortCode(it.item_id || it.id),
        description: String(it.item_name || "Item"),
        unitPrice: Number(it.price) || 0,
        quantity: Number(it.quantity) || 1,
      }));
      setItems(mapped);

      const hasService = (orderItems || []).some((it) => it.item_type === "servico");
      const hasProduct = (orderItems || []).some((it) => it.item_type === "produto");
      if (hasService && hasProduct) setOrderType("servico_venda");
      else if (hasProduct) setOrderType("venda");
      else setOrderType("servico");

      setDiscount(0);
      toast.success(`Dados do pedido #${String(order.id).slice(0, 6).toUpperCase()} carregados!`);
    } catch {
      toast.error("Erro ao carregar pedido.");
    } finally {
      setLoadingOrder(false);
    }
  };

  // Auto-carrega quando vem de /private/pedidos?orderId=...
  useEffect(() => {
    if (orderIdParam) {
      loadOrderById(orderIdParam);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderIdParam]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return catalog.slice(0, 8);
    return catalog
      .filter((c) => c.name.toLowerCase().includes(q) || c.idLabel.toLowerCase().includes(q))
      .slice(0, 12);
  }, [catalog, catalogSearch]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return [];
    return clientes
      .filter((c) => c.nome?.toLowerCase().includes(q) || (c.telefone || "").includes(q))
      .slice(0, 6);
  }, [clientes, clientSearch]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    if (!q) return recentOrders.slice(0, 6);
    return recentOrders
      .filter((o) => {
        const cli = Array.isArray(o.clientes) ? o.clientes[0] : o.clientes;
        return (
          o.id.toLowerCase().includes(q) ||
          (cli?.nome || "").toLowerCase().includes(q)
        );
      })
      .slice(0, 8);
  }, [recentOrders, orderSearch]);

  const subtotal = useMemo(
    () => items.reduce((sum, it) => sum + (Number(it.unitPrice) || 0) * (Number(it.quantity) || 1), 0),
    [items]
  );
  const total = Math.max(0, subtotal - (Number(discount) || 0));

  const addCatalogItem = (entry: CatalogEntry) => {
    setItems((prev) => [
      ...prev,
      { id: entry.idLabel, description: entry.name, unitPrice: entry.price, quantity: 1 },
    ]);
    setCatalogSearch("");
    toast.success(`${entry.name} adicionado`);
  };

  const addManualItem = () => {
    setItems((prev) => [...prev, { id: "", description: "", unitPrice: 0, quantity: 1 }]);
  };

  const updateItem = (idx: number, patch: Partial<OrcamentoOSItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const removeItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Selecione uma imagem (PNG, JPG ou WEBP).");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("A logo deve ter no máximo 2MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      setLogoUrl(result);
      try {
        localStorage.setItem(LOGO_STORAGE_KEY, result);
      } catch {
        toast.warning("Logo aplicada só nesta sessão (arquivo grande para cache local).");
      }
      toast.success("Logo atualizada!");
    };
    reader.readAsDataURL(file);
  };

  const resetLogo = () => {
    setLogoUrl(DEFAULT_LOGO);
    try {
      localStorage.removeItem(LOGO_STORAGE_KEY);
    } catch {
      /* ignora */
    }
    toast.success("Logo restaurada para a padrão.");
  };

  const pdfData: OrcamentoOSData = {
    osNumber,
    date,
    validityDays,
    orderType,
    companyName,
    companySubtitle,
    responsibleLabel,
    attentionText: customAttention || undefined,
    clientName,
    clientPhone,
    clientAddress,
    items,
    discount,
    minRows,
    logoUrl,
  };

  const handleDownload = async () => {
    setGenerating(true);
    try {
      await downloadOrcamentoOSPDF(pdfData);
      toast.success("PDF baixado com sucesso!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao gerar PDF");
    } finally {
      setGenerating(false);
    }
  };

  const handlePreview = async () => {
    setGenerating(true);
    try {
      await openOrcamentoOSPDFPreview(pdfData);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao abrir PDF");
    } finally {
      setGenerating(false);
    }
  };

  const blankRowsCount = Math.max(0, minRows - items.length);

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-montserrat text-2xl font-bold text-white">Orçamento / Ordem de Serviço (PDF)</h1>
          <p className="mt-1 text-sm text-white/50">
            Preencha os dados ou carregue de um pedido para gerar o PDF personalizado com sua logo.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handlePreview}
            disabled={generating}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-white transition-all hover:bg-white/[0.08] disabled:opacity-50"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
            Visualizar / Imprimir
          </button>
          <button
            onClick={handleDownload}
            disabled={generating}
            className="flex items-center gap-2 rounded-xl bg-[#1B3A57] px-4 py-2.5 text-sm font-bold text-white transition-all hover:bg-[#244c72] disabled:opacity-50"
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Baixar PDF
          </button>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-12">
        {/* COLUNA ESQUERDA: Formulário */}
        <div className="space-y-5 xl:col-span-6">
          {/* Importar de Pedido */}
          <section className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
              <ShoppingBag className="h-4 w-4 text-[#C9A84C]" />
              Carregar de um Pedido existente
              {loadingOrder && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/50" />}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" />
              <input
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Buscar pedido por ID ou nome do cliente..."
                className="w-full rounded-xl border border-white/10 bg-black/40 py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-white/30 focus:border-[#C9A84C]/50 focus:outline-none"
              />
            </div>
            {filteredOrders.length > 0 && (
              <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                {filteredOrders.map((o) => {
                  const cli = Array.isArray(o.clientes) ? o.clientes[0] : o.clientes;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => loadOrderById(o.id)}
                      className="flex w-full items-center justify-between rounded-lg border border-white/[0.05] bg-white/[0.02] px-3 py-2 text-left text-xs transition-colors hover:bg-white/[0.06]"
                    >
                      <span className="truncate text-white/80">
                        <strong className="font-mono text-[#C9A84C]">#{o.id.slice(0, 6).toUpperCase()}</strong>{" "}
                        — {cli?.nome || "Sem cliente"}
                      </span>
                      <span className="ml-2 shrink-0 text-white/50">R$ {formatBRL(Number(o.total) || 0)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Logo e Cabeçalho */}
          <section className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Logo &amp; Cabeçalho</h2>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs text-white/80 hover:bg-white/[0.08]"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Trocar logo
                </button>
                {logoUrl !== DEFAULT_LOGO && (
                  <button
                    type="button"
                    onClick={resetLogo}
                    className="flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-white/50 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Padrão
                  </button>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-white/50">Nome da empresa</label>
                <input
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Subtítulo</label>
                <input
                  value={companySubtitle}
                  onChange={(e) => setCompanySubtitle(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-white/50">Nº OS</label>
                <input
                  value={osNumber}
                  onChange={(e) => setOsNumber(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 font-mono text-sm text-white focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Data</label>
                <input
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  placeholder="DD/MM/AAAA"
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Validade (dias)</label>
                <input
                  type="number"
                  min={0}
                  value={validityDays}
                  onChange={(e) => setValidityDays(Number(e.target.value) || 0)}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
            </div>

            {/* Tipo de Ordem */}
            <div>
              <label className="mb-2 block text-xs text-white/50">Tipo de Ordem</label>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { key: "servico", label: "SERVIÇO" },
                  { key: "venda", label: "VENDA" },
                  { key: "servico_venda", label: "SERVIÇO + VENDA" },
                ] as { key: OrderTypeOption; label: string }[]).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setOrderType(opt.key)}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                      orderType === opt.key
                        ? "border-[#C9A84C] bg-[#C9A84C]/15 text-[#C9A84C]"
                        : "border-white/10 bg-white/[0.02] text-white/60 hover:bg-white/[0.05]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Dados do Cliente */}
          <section className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <User className="h-4 w-4 text-[#C9A84C]" />
              Dados do Cliente
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" />
              <input
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                placeholder="Buscar cliente cadastrado (opcional)..."
                className="w-full rounded-xl border border-white/10 bg-black/40 py-2 pl-9 pr-3 text-xs text-white placeholder:text-white/30 focus:border-[#C9A84C]/50 focus:outline-none"
              />
              {filteredClients.length > 0 && (
                <div className="mt-1 space-y-1 rounded-xl border border-white/10 bg-[#141414] p-1">
                  {filteredClients.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setClientName(c.nome || "");
                        setClientPhone(c.telefone || "");
                        setClientAddress(formatAddress(c.endereco));
                        setClientSearch("");
                      }}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs text-white/80 hover:bg-white/[0.06]"
                    >
                      <span>{c.nome}</span>
                      <span className="text-white/40">{c.telefone || ""}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs text-white/50">Nome do cliente</label>
                <input
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Nome completo"
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Telefone</label>
                <input
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="(79) 99999-9999"
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Endereço</label>
                <input
                  value={clientAddress}
                  onChange={(e) => setClientAddress(e.target.value)}
                  placeholder="Rua, nº, bairro, cidade"
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-white/30 focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Itens / Busca no Sistema */}
          <section className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">Itens / Produtos / Serviços</h2>
              <button
                type="button"
                onClick={addManualItem}
                className="flex items-center gap-1.5 rounded-lg bg-[#C9A84C]/15 px-3 py-1.5 text-xs font-semibold text-[#C9A84C] hover:bg-[#C9A84C]/25"
              >
                <Plus className="h-3.5 w-3.5" />
                Item manual
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/40" />
              <input
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Buscar produto ou serviço no sistema..."
                className="w-full rounded-xl border border-white/10 bg-black/40 py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-white/30 focus:border-[#C9A84C]/50 focus:outline-none"
              />
            </div>

            {filteredCatalog.length > 0 && (
              <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-white/[0.05] bg-black/30 p-1.5">
                {filteredCatalog.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={() => addCatalogItem(entry)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-white/[0.06]"
                  >
                    <span className="flex min-w-0 items-center gap-2 text-white/85">
                      {entry.kind === "produto" ? (
                        <Package className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                      ) : (
                        <Wrench className="h-3.5 w-3.5 shrink-0 text-[#C9A84C]" />
                      )}
                      <span className="font-mono text-[11px] text-white/40">{entry.idLabel}</span>
                      <span className="truncate">{entry.name}</span>
                    </span>
                    <span className="shrink-0 font-semibold text-green-400">R$ {formatBRL(entry.price)}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Lista de itens adicionados */}
            {items.length > 0 && (
              <div className="space-y-2">
                {items.map((it, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] p-2.5"
                  >
                    <input
                      value={it.id}
                      onChange={(e) => updateItem(idx, { id: e.target.value })}
                      placeholder="ID"
                      className="col-span-2 rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 font-mono text-xs text-white focus:outline-none"
                    />
                    <input
                      value={it.description}
                      onChange={(e) => updateItem(idx, { description: e.target.value })}
                      placeholder="Descrição"
                      className="col-span-5 rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-xs text-white focus:outline-none"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={it.unitPrice}
                      onChange={(e) => updateItem(idx, { unitPrice: parseFloat(e.target.value) || 0 })}
                      placeholder="R$"
                      className="col-span-2 rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-right text-xs text-white focus:outline-none"
                    />
                    <input
                      type="number"
                      min={1}
                      value={it.quantity}
                      onChange={(e) => updateItem(idx, { quantity: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                      className="col-span-2 rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-center text-xs text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      className="col-span-1 flex items-center justify-center rounded-lg p-1.5 text-red-400 hover:bg-red-500/10"
                      aria-label="Remover item"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid gap-3 border-t border-white/[0.06] pt-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-white/50">Desconto (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={discount}
                  onChange={(e) => setDiscount(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Linhas mínimas na tabela</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={minRows}
                  onChange={(e) => setMinRows(Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 6)))}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white focus:border-[#C9A84C]/50 focus:outline-none"
                />
              </div>
              <div className="flex flex-col justify-center rounded-xl bg-white/[0.03] px-3 py-2 text-right">
                <span className="text-[11px] text-white/40">TOTAL</span>
                <span className="text-lg font-bold text-green-400">R$ {formatBRL(total)}</span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-white/50">Texto de atenção (opcional)</label>
                <input
                  value={customAttention}
                  onChange={(e) => setCustomAttention(e.target.value)}
                  placeholder={`Orçamento válido por ${validityDays} dias a partir da data de emissão.`}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white placeholder:text-white/30 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Assinatura responsável</label>
                <input
                  value={responsibleLabel}
                  onChange={(e) => setResponsibleLabel(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-xs text-white focus:outline-none"
                />
              </div>
            </div>
          </section>
        </div>

        {/* COLUNA DIREITA: Pré-visualização estilo A4 */}
        <div className="xl:col-span-6">
          <div className="sticky top-6 overflow-hidden rounded-xl border border-white/10 bg-white text-[#18202C] shadow-2xl">
            <div className="h-3 bg-[#1B3A57]" />
            <div className="p-6 sm:p-8 text-[12px] leading-snug">
              {/* Header */}
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={logoUrl}
                    alt="Logo"
                    className="h-14 w-14 object-contain"
                  />
                  <div>
                    <div className="text-xl font-extrabold tracking-tight text-[#122A41]">{companyName}</div>
                    <div className="text-[11px] text-[#586676]">{companySubtitle}</div>
                  </div>
                </div>

                <div className="min-w-[155px] rounded-md border border-[#122A41] px-3 py-2 text-[11px]">
                  <div className="border-b border-[#B4C0CE] pb-1">
                    <strong>Nº OS:</strong> {osNumber || "—"}
                  </div>
                  <div className="border-b border-[#B4C0CE] py-1">
                    <strong>Data:</strong> {date || "—"}
                  </div>
                  <div className="pt-1">
                    <strong>Validade da OS:</strong> {validityDays} {validityDays === 1 ? "dia" : "dias"}
                  </div>
                </div>
              </div>

              <h2 className="mt-5 text-[14px] font-bold text-[#18202C]">ORÇAMENTO / ORDEM DE SERVIÇO</h2>

              {/* Tipo de Ordem */}
              <div className="mt-4 border-b border-[#B4C0CE] pb-3">
                <div className="mb-2 text-[11px] font-bold uppercase">TIPO DE ORDEM</div>
                <div className="flex flex-wrap gap-5 text-[11px]">
                  {([
                    { key: "servico", label: "SERVIÇO" },
                    { key: "venda", label: "VENDA" },
                    { key: "servico_venda", label: "SERVIÇO + VENDA" },
                  ] as { key: OrderTypeOption; label: string }[]).map((opt) => (
                    <span key={opt.key} className="inline-flex items-center gap-1.5">
                      <span
                        className={`inline-flex h-3.5 w-3.5 items-center justify-center border border-[#122A41] text-[9px] font-bold ${
                          orderType === opt.key ? "bg-[#1B3A57] text-white" : "bg-white"
                        }`}
                      >
                        {orderType === opt.key ? "✓" : ""}
                      </span>
                      {opt.label}
                    </span>
                  ))}
                </div>
              </div>

              {/* Dados do Cliente */}
              <div className="mt-4 border-b border-[#B4C0CE] pb-3 space-y-2">
                <div className="text-[11px] font-bold uppercase">DADOS DO CLIENTE</div>
                <div className="flex gap-2">
                  <span>Cliente:</span>
                  <span className="flex-1 border-b border-[#B4C0CE] font-semibold">{clientName}</span>
                </div>
                <div className="grid grid-cols-12 gap-3">
                  <div className="col-span-5 flex gap-1.5">
                    <span>Telefone:</span>
                    <span className="flex-1 border-b border-[#B4C0CE]">{clientPhone}</span>
                  </div>
                  <div className="col-span-7 flex gap-1.5">
                    <span>Endereço:</span>
                    <span className="flex-1 truncate border-b border-[#B4C0CE]">{clientAddress}</span>
                  </div>
                </div>
              </div>

              {/* Tabela */}
              <div className="mt-4">
                <div className="mb-2 text-[11px] font-bold uppercase">ITENS / PRODUTOS / SERVIÇOS</div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-[11px]">
                    <thead>
                      <tr className="bg-[#E0E8F1] text-[#18202C]">
                        <th className="border border-[#7D91A8] px-2 py-1.5 text-center w-14">ID</th>
                        <th className="border border-[#7D91A8] px-2 py-1.5 text-center">Produto / Serviço (Descrição)</th>
                        <th className="border border-[#7D91A8] px-2 py-1.5 text-center w-24">Valor Unitário (R$)</th>
                        <th className="border border-[#7D91A8] px-2 py-1.5 text-center w-12">Qtd</th>
                        <th className="border border-[#7D91A8] px-2 py-1.5 text-center w-24">Total (R$)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((it, idx) => (
                        <tr key={idx} className={idx % 2 === 1 ? "bg-[#ECF1F7]" : "bg-white"}>
                          <td className="border border-[#7D91A8] px-2 py-1.5 text-center font-mono text-[10px]">{it.id || "-"}</td>
                          <td className="border border-[#7D91A8] px-2 py-1.5">{it.description}</td>
                          <td className="border border-[#7D91A8] px-2 py-1.5 text-right">{formatBRL(it.unitPrice)}</td>
                          <td className="border border-[#7D91A8] px-2 py-1.5 text-center">{it.quantity}</td>
                          <td className="border border-[#7D91A8] px-2 py-1.5 text-right">{formatBRL(it.unitPrice * it.quantity)}</td>
                        </tr>
                      ))}
                      {Array.from({ length: blankRowsCount }).map((_, idx) => {
                        const rowIdx = items.length + idx;
                        return (
                          <tr key={`blank-${idx}`} className={rowIdx % 2 === 1 ? "bg-[#ECF1F7]" : "bg-white"}>
                            <td className="border border-[#7D91A8] px-2 py-2.5 text-center text-[#B4C0CE]">___</td>
                            <td className="border border-[#7D91A8] px-2 py-2.5 text-[#B4C0CE]">
                              <div className="h-[1px] bg-[#B4C0CE]" />
                            </td>
                            <td className="border border-[#7D91A8] px-2 py-2.5 text-[#B4C0CE]">
                              <div className="h-[1px] bg-[#B4C0CE]" />
                            </td>
                            <td className="border border-[#7D91A8] px-2 py-2.5 text-[#B4C0CE]">
                              <div className="h-[1px] bg-[#B4C0CE]" />
                            </td>
                            <td className="border border-[#7D91A8] px-2 py-2.5 text-[#B4C0CE]">
                              <div className="h-[1px] bg-[#B4C0CE]" />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Totais */}
                <div className="flex justify-end">
                  <table className="w-[180px] border-collapse text-[11px] -mt-[1px]">
                    <tbody>
                      <tr>
                        <td className="border border-[#7D91A8] px-2 py-1 text-right font-bold">Subtotal:</td>
                        <td className="border border-[#7D91A8] px-2 py-1 text-right font-bold w-24">R$ {formatBRL(subtotal)}</td>
                      </tr>
                      <tr>
                        <td className="border border-[#7D91A8] px-2 py-1 text-right">Desconto:</td>
                        <td className="border border-[#7D91A8] px-2 py-1 text-right">
                          {discount > 0 ? `- R$ ${formatBRL(discount)}` : "R$ _____"}
                        </td>
                      </tr>
                      <tr className="bg-[#ECF1F7]">
                        <td className="border border-[#7D91A8] px-2 py-1.5 text-right font-bold">TOTAL:</td>
                        <td className="border border-[#7D91A8] px-2 py-1.5 text-right font-bold">R$ {formatBRL(total)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Aviso */}
              <p className="mt-5 text-[11px]">
                <strong>ATENÇÃO:</strong>{" "}
                {customAttention.trim() ||
                  `Orçamento válido por ${validityDays} ${validityDays === 1 ? "dia" : "dias"} a partir da data de emissão.`}
              </p>

              {/* Assinaturas */}
              <div className="mt-10 grid grid-cols-2 gap-10 text-center text-[11px]">
                <div>
                  <div className="border-t border-[#18202C] pt-1.5">Assinatura do Cliente</div>
                </div>
                <div>
                  <div className="border-t border-[#18202C] pt-1.5">{responsibleLabel || "A.R Consertos - Responsável"}</div>
                </div>
              </div>
            </div>
            <div className="h-3 bg-[#1B3A57]" />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function OrcamentoOSPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-[#C9A84C]" />
        </div>
      }
    >
      <OrcamentoOSContent />
    </Suspense>
  );
}
