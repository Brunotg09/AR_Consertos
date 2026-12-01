"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Check,
  ChevronRight,
  CircleDollarSign,
  Loader2,
  Package,
  Pencil,
  Plus,
  ShoppingCart,
  Target,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { format, startOfMonth } from "date-fns";
import { ptBR } from "date-fns/locale";
import { formatBRL } from "@/lib/partner-utils";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/* ──────────────────────────────────────────────────────────
 * TIPOS
 * ────────────────────────────────────────────────────────── */

type InvestmentStatus = "planned" | "purchased" | "cancelled";

interface Investment {
  id: string;
  goal_id: string | null;
  title: string;
  estimated_value: number;
  paid_value: number;
  status: InvestmentStatus;
  notes: string | null;
  purchased_at: string | null;
  created_at: string;
}

interface Calculations {
  /** Base da meta: receita propria + comissao dos parceiros (nunca o valor integral da oferta) */
  base_meta: number;
  receita_propria: number;
  revenue_target: number;
  progresso_meta_percent: number;
  falta_para_meta: number;
  projecao_mes: number;
  meta_atingida: boolean;
  orders_with_own_revenue: number;
  ticket_medio_proprio: number;

  /** Faturamento DA EMPRESA = receita propria + comissao dos parceiros */
  faturamento_empresa: number;
  gross_parceiros: number;
  repasse_parceiros: number;
  comissao_recebida: number;
  margin_retida: number;
  margin_percent: number;
  margin_target: number;
  falta_para_margem: number;
  margin_atingida: boolean;

  investimento_orcado: number;
  investimento_gasto: number;
  backlog_orcado: number;
  backlog_count: number;
  resultado_liquido: number;
  margin_liquida_percent: number;
}

interface GoalsResponse {
  goal: { id: string; month: string; revenue_target: number; margin_target: number } | null;
  month: string;
  calculations: Calculations;
  investments: Investment[];
}

/* ──────────────────────────────────────────────────────────
 * HELPERS
 * ────────────────────────────────────────────────────────── */

function currentMonth(): string {
  return format(startOfMonth(new Date()), "yyyy-MM");
}

function formatMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return format(new Date(y, (m ?? 1) - 1, 1), "MMMM/yyyy", { locale: ptBR });
}

const STATUS_LABEL: Record<InvestmentStatus, string> = {
  planned: "Planejado",
  purchased: "Comprado",
  cancelled: "Cancelado",
};

/* ──────────────────────────────────────────────────────────
 * COMPONENTE
 * ────────────────────────────────────────────────────────── */

export function AdminGoalsPanel({ month: monthProp }: { month?: string }) {
  const [month, setMonth] = useState(monthProp ?? currentMonth());
  const [data, setData] = useState<GoalsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Formulário de meta (editável inline)
  const [revenueTarget, setRevenueTarget] = useState("");
  const [marginTarget, setMarginTarget] = useState("");

  // Modal de item
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Investment | null>(null);
  const [itemTitle, setItemTitle] = useState("");
  const [itemEstimated, setItemEstimated] = useState("");
  const [itemPaid, setItemPaid] = useState("");
  const [itemNotes, setItemNotes] = useState("");
  const [itemStatus, setItemStatus] = useState<InvestmentStatus>("planned");
  const [itemSaving, setItemSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/goals?month=${month}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Falha ao carregar as metas");
      const json = (await res.json()) as GoalsResponse;
      setData(json);
      setRevenueTarget(String(Number(json.goal?.revenue_target ?? 0)));
      setMarginTarget(String(Number(json.goal?.margin_target ?? 0)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível carregar as metas");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    load();
  }, [load]);

  const calc = data?.calculations;

  const monthItems = useMemo(
    () =>
      data?.goal
        ? (data.investments ?? []).filter(
            (i) => i.goal_id === data.goal?.id && i.status !== "cancelled"
          )
        : [],
    [data]
  );

  const backlogItems = useMemo(
    () => (data?.investments ?? []).filter((i) => !i.goal_id && i.status !== "cancelled"),
    [data]
  );

  /* ---- Salvar meta ---- */
  const saveGoal = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/admin/goals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month,
          revenue_target: Number(revenueTarget) || 0,
          margin_target: Number(marginTarget) || 0,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao salvar");
      toast.success("Metas atualizadas");
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar as metas");
    } finally {
      setSaving(false);
    }
  };

  /* ---- Modal de item ---- */
  const openNewItem = () => {
    setEditingItem(null);
    setItemTitle("");
    setItemEstimated("");
    setItemPaid("");
    setItemNotes("");
    setItemStatus("planned");
    setItemModalOpen(true);
  };

  const openEditItem = (item: Investment) => {
    setEditingItem(item);
    setItemTitle(item.title);
    setItemEstimated(String(Number(item.estimated_value ?? 0)));
    setItemPaid(String(Number(item.paid_value ?? 0)));
    setItemNotes(item.notes ?? "");
    setItemStatus(item.status);
    setItemModalOpen(true);
  };

  const saveItem = async () => {
    if (!itemTitle.trim()) {
      toast.error("Informe o que precisa comprar");
      return;
    }
    setItemSaving(true);
    try {
      const body = {
        title: itemTitle.trim(),
        estimated_value: Number(itemEstimated) || 0,
        paid_value: Number(itemPaid) || 0,
        notes: itemNotes.trim() || null,
        status: itemStatus,
        goal_id: editingItem ? editingItem.goal_id : data?.goal?.id ?? null,
        purchased_at:
          itemStatus === "purchased"
            ? editingItem?.purchased_at ?? new Date().toISOString()
            : null,
      };

      const res = editingItem
        ? await fetch("/api/admin/goals/investments", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...body, id: editingItem.id }),
          })
        : await fetch("/api/admin/goals/investments", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao salvar o item");
      toast.success(editingItem ? "Item atualizado" : "Item adicionado");
      setItemModalOpen(false);
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar o item");
    } finally {
      setItemSaving(false);
    }
  };

  /* ---- Marcar como comprado (abre o modal ja em "Comprado") ---- */
  const openPurchaseItem = (item: Investment) => {
    setEditingItem(item);
    setItemTitle(item.title);
    setItemEstimated(String(Number(item.estimated_value ?? 0)));
    setItemPaid(
      Number(item.paid_value ?? 0) > 0
        ? String(Number(item.paid_value))
        : String(Number(item.estimated_value ?? 0))
    );
    setItemNotes(item.notes ?? "");
    setItemStatus("purchased");
    setItemModalOpen(true);
  };

  /* ---- Alocar item do backlog no mes ---- */
  const allocateToMonth = async (item: Investment) => {
    if (!data?.goal?.id) {
      toast.error("Defina uma meta de receita para o mês antes de alocar itens");
      return;
    }
    try {
      const res = await fetch("/api/admin/goals/investments", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id, goal_id: data.goal.id }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao alocar");
      toast.success("Item alocado neste mês");
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível alocar o item");
    }
  };

  /* ---- Remover ---- */
  const removeItem = async (item: Investment) => {
    if (!confirm(`Remover "${item.title}" da lista?`)) return;
    try {
      const res = await fetch(`/api/admin/goals/investments/${item.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Falha ao remover");
      toast.success("Item removido");
      load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível remover o item");
    }
  };

  /* ──────────────────────────────────────────────────────────
   * RENDER
   * ────────────────────────────────────────────────────────── */

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Seletor de mês */}
      <div className="flex flex-col gap-3 rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-montserrat text-lg font-bold text-white">Metas & Economia</h2>
          <p className="text-xs text-white/50">
            {formatMonthLabel(month)} — meta de receita, margem e investimentos
          </p>
        </div>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white outline-none focus:border-[#C9A84C]/50"
        />
      </div>

      {/* ────────────────────────────────────────────────
       * BLOCO A — META DE RECEITA MENSAL
       * ──────────────────────────────────────────────── */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-6">
        <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 font-montserrat text-base font-bold text-white">
              <Target className="h-4 w-4 text-[#C9A84C]" /> Meta de Receita Mensal
            </h3>
            <p className="mt-0.5 text-xs text-white/50">
              Base: receita própria + comissão dos parceiros. O valor integral da oferta não conta na meta.
            </p>
          </div>

          <div className="flex items-end gap-2">
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-white/40">
                Meta (R$)
              </label>
              <input
                type="number"
                min="0"
                step="100"
                value={revenueTarget}
                onChange={(e) => setRevenueTarget(e.target.value)}
                className="w-36 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white outline-none focus:border-[#C9A84C]/50"
              />
            </div>
            <button
              onClick={saveGoal}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-xl bg-[#C9A84C] px-3 py-2 text-xs font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Salvar
            </button>
          </div>
        </div>

        <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <p className="font-bebas text-3xl text-white">
            {formatBRL(calc?.base_meta ?? 0)}
          </p>
          <p className="text-sm text-white/50">Realizado em {formatMonthLabel(month)}</p>
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/45">
          <span>
            Receita própria{" "}
            <strong className="font-semibold text-white/75">
              {formatBRL(calc?.receita_propria ?? 0)}
            </strong>
          </span>
          <span>
            + Comissão dos parceiros{" "}
            <strong className="font-semibold text-emerald-400">
              {formatBRL(calc?.comissao_recebida ?? 0)}
            </strong>
          </span>
          <span className="text-white/25">
            (valor integral das ofertas de parceiros:{" "}
            {formatBRL(calc?.gross_parceiros ?? 0)} — não entra na meta)
          </span>
        </div>

        <div className="relative h-3 overflow-hidden rounded-full bg-white/5">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              calc?.meta_atingida ? "bg-emerald-500" : "bg-[#C9A84C]"
            }`}
            style={{ width: `${Math.min(100, calc?.progresso_meta_percent ?? 0)}%` }}
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-white/50">{calc?.progresso_meta_percent ?? 0}% da meta</span>
          {calc?.meta_atingida ? (
            <span className="text-emerald-400">🎉 Meta atingida!</span>
          ) : (
            <span className="text-[#E30613]">Faltam {formatBRL(calc?.falta_para_meta ?? 0)}</span>
          )}
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <MetricBox
            icon={<TrendingUp className="h-4 w-4 text-[#C9A84C]" />}
            label="Projeção fim do mês"
            value={formatBRL(calc?.projecao_mes ?? 0)}
            hint={
              (calc?.projecao_mes ?? 0) >= (calc?.revenue_target ?? 0) && (calc?.revenue_target ?? 0) > 0
                ? "No ritmo, a meta é batida"
                : "No ritmo, fica abaixo da meta"
            }
            tone={
              (calc?.projecao_mes ?? 0) >= (calc?.revenue_target ?? 0) && (calc?.revenue_target ?? 0) > 0
                ? "text-emerald-400"
                : "text-amber-400"
            }
          />
          <MetricBox
            icon={<BarChart3 className="h-4 w-4 text-[#8B5CF6]" />}
            label="Pedidos com receita própria"
            value={String(calc?.orders_with_own_revenue ?? 0)}
            hint={`Ticket médio ${formatBRL(calc?.ticket_medio_proprio ?? 0)}`}
          />
        </div>
      </div>

      {/* ────────────────────────────────────────────────
       * BLOCO B — MARGEM & ECONOMIA
       * ──────────────────────────────────────────────── */}
      <div className="rounded-2xl border border-[#8B5CF6]/20 bg-[#8B5CF6]/5 p-6">
        <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 font-montserrat text-base font-bold text-white">
              <TrendingUp className="h-4 w-4 text-[#8B5CF6]" /> Margem & Economia
            </h3>
            <p className="mt-0.5 text-xs text-white/50">
              O que a AR Consertos fatura (serviços próprios + comissão) e o que sobra depois dos investimentos
            </p>
          </div>

          <div className="flex items-end gap-2">
            <div>
              <label className="mb-1 block text-[10px] uppercase tracking-wider text-white/40">
                Meta de margem (%)
              </label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={marginTarget}
                onChange={(e) => setMarginTarget(e.target.value)}
                className="w-28 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white outline-none focus:border-[#C9A84C]/50"
              />
            </div>
            <button
              onClick={saveGoal}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-xl bg-[#C9A84C] px-3 py-2 text-xs font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Salvar
            </button>
          </div>
        </div>

        {/* 1) O que a empresa arrecadou */}
        <WaterfallSection title="O que a empresa arrecadou" hint="Base da meta e do % de margem" />
        <div className="space-y-1">
          <WaterfallRow
            label="Receita própria (serviços executados pela AR)"
            value={calc?.receita_propria ?? 0}
            hint="Produtos e serviços vendidos pela própria empresa"
          />
          <WaterfallRow
            label="+ Comissão dos parceiros (OS concluídas)"
            value={calc?.comissao_recebida ?? 0}
            hint="Taxa retida sobre as ofertas executadas por parceiros"
          />
          <WaterfallRow
            label="= Faturamento da empresa"
            value={calc?.faturamento_empresa ?? 0}
            hint="Isto é o que entra na meta de receita"
            strong
            tone="text-[#C9A84C]"
          />
        </div>

        {/* 3) Economia */}
        <WaterfallSection title="Economia" hint="Investimentos em compras e melhorias" />
        <div className="space-y-1">
          <WaterfallRow
            label="(−) Investimento em compras/melhorias"
            value={-(calc?.investimento_gasto ?? 0)}
            hint={`Orçado ${formatBRL(calc?.investimento_orcado ?? 0)} · só o que foi comprado conta`}
            tone="text-[#E30613]"
          />
          <WaterfallRow
            label="(=) Resultado líquido"
            value={calc?.resultado_liquido ?? 0}
            hint={`Margem líquida ${calc?.margin_liquida_percent ?? 0}% sobre o volume vendido`}
            strong
            tone={(calc?.resultado_liquido ?? 0) >= 0 ? "text-emerald-400" : "text-[#E30613]"}
          />
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <MetricBox
            icon={<TrendingUp className="h-4 w-4 text-[#8B5CF6]" />}
            label="Margem sobre o faturamento da empresa"
            value={`${calc?.margin_percent ?? 0}%`}
            hint={`\${formatBRL(calc?.faturamento_empresa ?? 0)} retidos · meta \${calc?.margin_target ?? 0}%`}
            tone={
              (calc?.margin_target ?? 0) > 0 && (calc?.margin_percent ?? 0) >= (calc?.margin_target ?? 0)
                ? "text-emerald-400"
                : "text-white"
            }
          />
          <MetricBox
            icon={<Target className="h-4 w-4 text-[#E30613]" />}
            label="Falta para a meta de margem"
            value={formatBRL(calc?.falta_para_margem ?? 0)}
            hint={
              (calc?.margin_target ?? 0) > 0 && (calc?.margin_percent ?? 0) >= (calc?.margin_target ?? 0)
                ? "Margem meta atingida"
                : "no faturamento atual"
            }
            tone={
              (calc?.margin_target ?? 0) > 0 && (calc?.margin_percent ?? 0) >= (calc?.margin_target ?? 0)
                ? "text-emerald-400"
                : "text-[#E30613]"
            }
          />
          <MetricBox
            icon={<ShoppingCart className="h-4 w-4 text-[#C9A84C]" />}
            label="Backlog de compras"
            value={formatBRL(calc?.backlog_orcado ?? 0)}
            hint={`${calc?.backlog_count ?? 0} item(ns) sem mês definido`}
          />
        </div>
      </div>

      {/* ────────────────────────────────────────────────
       * BLOCO C — LISTA DE COMPRAS & MELHORIAS
       * ──────────────────────────────────────────────── */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-6">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 font-montserrat text-base font-bold text-white">
              <Package className="h-4 w-4 text-[#C9A84C]" /> Compras & Melhorias
            </h3>
            <p className="mt-0.5 text-xs text-white/50">
              O que a empresa precisa comprar ou melhorar — alocado em {formatMonthLabel(month)}
            </p>
          </div>
          <button
            onClick={openNewItem}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-4 py-2 text-xs font-bold text-black transition-opacity hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo item
          </button>
        </div>

        {/* Progresso orçado vs gasto */}
        <div className="mb-5 rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-white/50">
              Orçado {formatBRL(calc?.investimento_orcado ?? 0)} · Gasto{" "}
              {formatBRL(calc?.investimento_gasto ?? 0)}
            </span>
            <span className="text-white/70">
              {calc && calc.investimento_orcado > 0
                ? `${Math.round((calc.investimento_gasto / calc.investimento_orcado) * 100)}% utilizado`
                : "0% utilizado"}
            </span>
          </div>
          <div className="relative h-2.5 overflow-hidden rounded-full bg-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#C9A84C] to-[#E30613] transition-all duration-500"
              style={{
                width: `${
                  calc && calc.investimento_orcado > 0
                    ? Math.min(100, (calc.investimento_gasto / calc.investimento_orcado) * 100)
                    : 0
                }%`,
              }}
            />
          </div>
        </div>

        {/* Itens do mês */}
        {monthItems.length === 0 ? (
          <p className="py-6 text-center text-sm text-white/40">
            Nenhum item planejado para {formatMonthLabel(month)}.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-left">
                  <th className="pb-3 text-xs font-medium text-white/50">Item</th>
                  <th className="pb-3 text-right text-xs font-medium text-white/50">Estimado</th>
                  <th className="pb-3 text-center text-xs font-medium text-white/50">Status</th>
                  <th className="pb-3 text-right text-xs font-medium text-white/50">Pago</th>
                  <th className="pb-3 text-right text-xs font-medium text-white/50">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {monthItems.map((item) => (
                  <tr key={item.id} className="hover:bg-white/[0.02]">
                    <td className="py-3 pr-3">
                      <p className="text-sm font-medium text-white">{item.title}</p>
                      {item.notes && <p className="mt-0.5 text-xs text-white/40">{item.notes}</p>}
                    </td>
                    <td className="py-3 text-right text-sm text-white/70">
                      {formatBRL(Number(item.estimated_value ?? 0))}
                    </td>
                    <td className="py-3 text-center">
                      <StatusBadge status={item.status} />
                    </td>
                    <td className="py-3 text-right text-sm">
                      {item.status === "purchased" || Number(item.paid_value ?? 0) > 0 ? (
                        <span
                          className={
                            item.status === "purchased"
                              ? "font-medium text-emerald-400"
                              : "font-medium text-amber-400"
                          }
                        >
                          {formatBRL(Number(item.paid_value ?? 0))}
                        </span>
                      ) : (
                        <span className="text-white/30">—</span>
                      )}
                    </td>
                    <td className="py-3">
                      <div className="flex items-center justify-end gap-1">
                        {item.status === "planned" && (
                          <button
                            onClick={() => openPurchaseItem(item)}
                            title="Marcar como comprado"
                            className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-emerald-500/10 hover:text-emerald-400"
                          >
                            <Check className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          onClick={() => openEditItem(item)}
                          title="Editar"
                          className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => removeItem(item)}
                          title="Remover"
                          className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-[#E30613]/10 hover:text-[#E30613]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Backlog */}
        {backlogItems.length > 0 && (
          <div className="mt-6 rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
            <h4 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/50">
              <ChevronRight className="h-3.5 w-3.5" />
              No que a empresa está precisando (sem mês definido)
            </h4>
            <ul className="space-y-2">
              {backlogItems.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm text-white">{item.title}</p>
                    {item.notes && <p className="truncate text-xs text-white/40">{item.notes}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-white/60">
                      {formatBRL(Number(item.estimated_value ?? 0))}
                    </span>
                    <button
                      onClick={() => allocateToMonth(item)}
                      className="rounded-lg border border-[#C9A84C]/30 bg-[#C9A84C]/10 px-2.5 py-1 text-[10px] font-semibold text-[#C9A84C] transition-colors hover:bg-[#C9A84C]/20"
                    >
                      Alocar neste mês
                    </button>
                    <button
                      onClick={() => removeItem(item)}
                      className="rounded-lg p-1 text-white/40 transition-colors hover:bg-[#E30613]/10 hover:text-[#E30613]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* ────────────────────────────────────────────────
       * MODAL — ITEM
       * ──────────────────────────────────────────────── */}
      <Dialog open={itemModalOpen} onOpenChange={setItemModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingItem ? "Editar item" : "Novo item de compra/melhoria"}
            </DialogTitle>
            <DialogDescription>
              O que a empresa precisa comprar ou melhorar. Registre o valor estimado; quando
              comprar, marque o status como <strong>Comprado</strong> e informe o valor realmente
              pago — é ele que entra no cálculo do investimento realizado.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-xs text-white/50">O que precisa?</label>
              <input
                type="text"
                value={itemTitle}
                onChange={(e) => setItemTitle(e.target.value)}
                placeholder="Ex.: Ar-condicionado 12k para a loja"
                className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none placeholder:text-white/25 focus:border-[#C9A84C]/50"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-white/50">Valor estimado (R$)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={itemEstimated}
                  onChange={(e) => setItemEstimated(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none focus:border-[#C9A84C]/50"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">
                  Valor pago (R$)
                  {itemStatus === "purchased" && (
                    <span className="ml-1 text-emerald-400">— já foi pago</span>
                  )}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={itemPaid}
                  onChange={(e) => setItemPaid(e.target.value)}
                  placeholder="0.00"
                  className={`w-full rounded-xl border px-4 py-2.5 text-sm text-white outline-none focus:border-[#C9A84C]/50 ${
                    itemStatus === "purchased"
                      ? "border-emerald-500/40 bg-emerald-500/[0.05]"
                      : "border-white/10 bg-white/[0.03]"
                  }`}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-white/50">Status</label>
              <select
                value={itemStatus}
                onChange={(e) => {
                  const next = e.target.value as InvestmentStatus;
                  setItemStatus(next);
                  if (next === "purchased" && !Number(itemPaid)) {
                    setItemPaid(itemEstimated);
                  }
                }}
                className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none focus:border-[#C9A84C]/50"
              >
                <option value="planned">Planejado — ainda não foi comprado</option>
                <option value="purchased">Comprado — já foi pago</option>
                <option value="cancelled">Cancelado — não vai mais comprar</option>
              </select>
              <p className="mt-1 text-[11px] leading-relaxed text-white/35">
                O <strong>valor pago</strong> só conta como investimento realizado quando o status é{" "}
                <strong>Comprado</strong>. Enquanto for Planejado, ele fica apenas como referência.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs text-white/50">Observação</label>
              <textarea
                value={itemNotes}
                onChange={(e) => setItemNotes(e.target.value)}
                rows={2}
                placeholder="Detalhes, link, fornecedor..."
                className="w-full resize-none rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none placeholder:text-white/25 focus:border-[#C9A84C]/50"
              />
            </div>
          </div>

          <DialogFooter>
            <button
              onClick={() => setItemModalOpen(false)}
              className="rounded-xl border border-white/10 px-4 py-2.5 text-sm text-white/70 transition-colors hover:bg-white/[0.04]"
            >
              Cancelar
            </button>
            <button
              onClick={saveItem}
              disabled={itemSaving}
              className="flex items-center gap-2 rounded-xl bg-[#C9A84C] px-4 py-2.5 text-sm font-bold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {itemSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              Salvar
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────
 * SUB-COMPONENTES
 * ────────────────────────────────────────────────────────── */

function MetricBox({
  icon,
  label,
  value,
  hint,
  tone = "text-white",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.03] p-4">
      <div className="flex items-center gap-2">
        {icon}
        <p className="text-[10px] uppercase tracking-wider text-white/40">{label}</p>
      </div>
      <p className={`mt-1 font-bebas text-2xl ${tone}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-white/40">{hint}</p>}
    </div>
  );
}

function WaterfallSection({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-1 mt-4 first:mt-0">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-white/45">{title}</p>
      {hint && <p className="text-[11px] text-white/30">{hint}</p>}
    </div>
  );
}

function WaterfallRow({
  label,
  value,
  hint,
  strong,
  tone = "text-white",
}: {
  label: string;
  value: number;
  hint?: string;
  strong?: boolean;
  tone?: string;
}) {
  return (
    <div
      className={`flex flex-col gap-1 rounded-lg px-3 py-2 sm:flex-row sm:items-center sm:justify-between ${
        strong ? "border border-white/[0.08] bg-white/[0.03]" : ""
      }`}
    >
      <div className="min-w-0">
        <p className={`text-sm ${strong ? "font-semibold text-white" : "text-white/70"}`}>{label}</p>
        {hint && <p className="text-[11px] text-white/35">{hint}</p>}
      </div>
      <p className={`font-montserrat text-base font-bold tabular-nums ${tone}`}>
        {formatBRL(value)}
      </p>
    </div>
  );
}

function StatusBadge({ status }: { status: InvestmentStatus }) {
  const styles: Record<InvestmentStatus, string> = {
    planned: "bg-amber-500/15 text-amber-400 border-amber-500/30",
    purchased: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    cancelled: "bg-white/5 text-white/40 border-white/10",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${styles[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}
