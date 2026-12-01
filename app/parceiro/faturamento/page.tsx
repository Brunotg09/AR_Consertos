"use client";

import { formatBRL } from "@/lib/partner-utils";
import { format } from "date-fns";
import {
  BarChart3,
  Calendar,
  Crown,
  DollarSign,
  Download,
  FileText,
  Loader2,
  Lock,
  PiggyBank,
  Save,
  Target,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

type Tab = "overview" | "goals" | "detailed" | "export";

interface PeriodStats {
  revenue: number;
  received: number;
  toReceive: number;
  services: number;
  avgTicket: number;
}

interface SeriesPoint {
  month: string;
  label: string;
  revenue: number;
  services: number;
}

interface FaturamentoOverview {
  currentMonth: PeriodStats;
  lastMonth: PeriodStats;
  ytd: PeriodStats;
  series: SeriesPoint[];
  pending: number;
  overdue: number;
}

interface GoalsData {
  revenue_target: number;
  savings_mode: "percentage" | "fixed";
  savings_value: number;
  actual_revenue: number;
  completed_services: number;
  progress_percentage: number;
  projected_savings: number;
  missing_to_target: number;
  is_target_met: boolean;
  has_goal: boolean;
}

interface DetailedItem {
  id: string;
  client_name: string;
  category: string | null;
  total: number;
  partner_value: number;
  status: string;
  completed_at: string | null;
  created_at: string;
}

interface Limits {
  planName: string;
  allowsGoalsEconomy: boolean;
  allowsAdvancedReports: boolean;
  isBasico: boolean;
}

const EMPTY_OVERVIEW: FaturamentoOverview = {
  currentMonth: { revenue: 0, received: 0, toReceive: 0, services: 0, avgTicket: 0 },
  lastMonth: { revenue: 0, received: 0, toReceive: 0, services: 0, avgTicket: 0 },
  ytd: { revenue: 0, received: 0, toReceive: 0, services: 0, avgTicket: 0 },
  series: [],
  pending: 0,
  overdue: 0,
};

const EMPTY_GOALS: GoalsData = {
  revenue_target: 0,
  savings_mode: "percentage",
  savings_value: 0,
  actual_revenue: 0,
  completed_services: 0,
  progress_percentage: 0,
  projected_savings: 0,
  missing_to_target: 0,
  is_target_met: false,
  has_goal: false,
};

const DEFAULT_LIMITS: Limits = {
  planName: "Básico",
  allowsGoalsEconomy: false,
  allowsAdvancedReports: false,
  isBasico: true,
};

export default function FaturamentoPage() {
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<FaturamentoOverview>(EMPTY_OVERVIEW);
  const [goals, setGoals] = useState<GoalsData>(EMPTY_GOALS);
  const [detailed, setDetailed] = useState<DetailedItem[]>([]);
  const [limits, setLimits] = useState<Limits>(DEFAULT_LIMITS);
  const [selectedMonth, setSelectedMonth] = useState(format(new Date(), "yyyy-MM"));

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/partner/faturamento?month=${selectedMonth}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Falha ao carregar faturamento");
      const data = await res.json();
      setOverview(data.overview ?? EMPTY_OVERVIEW);
      setGoals(data.goals ?? EMPTY_GOALS);
      setDetailed(data.detailed ?? []);
      setLimits(data.limits ?? DEFAULT_LIMITS);
    } catch {
      toast.error("Não foi possível carregar o faturamento");
      setOverview(EMPTY_OVERVIEW);
      setGoals(EMPTY_GOALS);
      setDetailed([]);
    } finally {
      setLoading(false);
    }
  }, [selectedMonth]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "overview", label: "Visão Geral", icon: <DollarSign className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> },
    { id: "goals", label: "Metas & Economia", icon: <Target className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> },
    { id: "detailed", label: "Detalhado", icon: <BarChart3 className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> },
    { id: "export", label: "Exportar", icon: <Download className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> },
  ];

  const handleExport = (fmt: "csv" | "json") => {
    if (!detailed.length) {
      toast.error("Nenhum dado para exportar");
      return;
    }
    const headers = ["ID", "Cliente", "Categoria", "Total", "Seu Valor", "Status", "Concluído em", "Criado em"];
    const rows = detailed.map((d) => [
      d.id.slice(0, 8),
      `"${d.client_name.replace(/"/g, '""')}"`,
      `"${(d.category ?? "").replace(/"/g, '""')}"`,
      d.total.toFixed(2),
      d.partner_value.toFixed(2),
      d.status,
      d.completed_at ? format(new Date(d.completed_at), "dd/MM/yyyy") : "",
      format(new Date(d.created_at), "dd/MM/yyyy"),
    ]);
    let content: string;
    let mime: string;
    let ext: string;
    if (fmt === "csv") {
      content = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
      mime = "text/csv; charset=utf-8";
      ext = "csv";
    } else {
      content = JSON.stringify(detailed, null, 2);
      mime = "application/json";
      ext = "json";
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `faturamento_${selectedMonth}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exportado como ${fmt.toUpperCase()}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-bebas text-3xl tracking-wide text-white">Faturamento</h1>
          <p className="mt-1 text-sm text-white/40">
            Acompanhe o que você recebe pelos seus serviços
          </p>
        </div>
        <div className="relative">
          <Calendar className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/30" />
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="rounded-xl border border-white/5 bg-white/[0.03] py-2.5 pl-11 pr-4 text-sm text-white outline-none focus:border-[#C9A84C]/50"
          />
        </div>
      </div>

      {/* Abas — grid responsivo: 2x2 no mobile, 4 colunas preenchendo a largura da pagina */}
      <div
        role="tablist"
        aria-label="Seções do faturamento"
        className="grid grid-cols-2 gap-1 rounded-xl border border-white/5 bg-white/[0.02] p-1 sm:grid-cols-4"
      >
        {tabs.map((tab) => {
          const locked =
            (tab.id === "goals" && !limits.allowsGoalsEconomy) ||
            (tab.id === "detailed" && !limits.allowsAdvancedReports);
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-xs font-medium transition-colors sm:px-3 sm:text-sm ${
                isActive
                  ? "bg-[#C9A84C] text-black"
                  : "text-white/60 hover:bg-white/[0.04] hover:text-white"
              }`}
            >
              <span className="shrink-0">{tab.icon}</span>
              <span className="truncate">{tab.label}</span>
              {locked && <Lock className="h-3 w-3 shrink-0 opacity-70" />}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16 ">
          <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
        </div>
      ) : activeTab === "overview" ? (
        <OverviewTab overview={overview} isBasico={limits.isBasico} />
      ) : activeTab === "goals" ? (
        limits.allowsGoalsEconomy ? (
          <GoalsTab
            goals={goals}
            month={selectedMonth}
            onSaved={fetchData}
          />
        ) : (
          <PlanLock
            title="Metas & Economia"
            description="Defina metas mensais de faturamento e acompanhe a economia gerada. Disponível nos planos Premium e Cortesia."
          />
        )
      ) : activeTab === "detailed" ? (
        limits.allowsAdvancedReports ? (
          <DetailedTab detailed={detailed} />
        ) : (
          <PlanLock
            title="Relatório detalhado"
            description="Relatórios avançados com o detalhamento de cada OS estão disponíveis nos planos Premium e Cortesia."
          />
        )
      ) : limits.allowsAdvancedReports ? (
        <ExportTab detailed={detailed} onExport={handleExport} />
      ) : (
        <PlanLock
          title="Exportar dados"
          description="Exportação em CSV/JSON faz parte dos relatórios avançados (Premium/Cortesia)."
        />
      )}
    </div>
  );
}

function PlanLock({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#C9A84C]/10 p-8 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#C9A84C]/15 text-[#C9A84C]">
        <Lock className="h-7 w-7" />
      </div>
      <h3 className="mt-4 font-bebas text-xl tracking-wide text-white">{title}</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-white/60">{description}</p>
      <Link
        href="/parceiro/planos"
        className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90"
      >
        <Crown className="h-4 w-4" />
        Conhecer o Premium
      </Link>
    </div>
  );
}

function OverviewTab({
  overview,
  isBasico,
}: {
  overview: FaturamentoOverview;
  isBasico: boolean;
}) {
  const cur = overview.currentMonth;
  const prev = overview.lastMonth;
  const pct = (now: number, before: number) =>
    before > 0 ? ((now - before) / before) * 100 : 0;
  const maxSeries = Math.max(...overview.series.map((s) => s.revenue), 1);
  const ytdTicket = overview.ytd.services
    ? overview.ytd.revenue / overview.ytd.services
    : 0;

  // Plano Básico: enxuto — quanto já caiu, quanto falta e quantos serviços fez.
  // Plano pago: mesmo detalhe + ticket, comparação e evolução mensal.
  const cards = isBasico
    ? [
        {
          label: "Já Recebido (Mês)",
          value: formatBRL(cur.received),
          change: 0,
          icon: PiggyBank,
          color: "text-emerald-400",
        },
        {
          label: "A Receber (Mês)",
          value: formatBRL(cur.toReceive),
          change: 0,
          icon: DollarSign,
          color: "text-[#C9A84C]",
        },
        {
          label: "Serviços Concluídos",
          value: String(cur.services),
          change: 0,
          icon: FileText,
          color: "text-blue-400",
        },
      ]
    : [
        {
          label: "Já Recebido (Mês)",
          value: formatBRL(cur.received),
          change: pct(cur.received, prev.received),
          icon: PiggyBank,
          color: "text-emerald-400",
        },
        {
          label: "A Receber (Mês)",
          value: formatBRL(cur.toReceive),
          change: 0,
          icon: DollarSign,
          color: "text-[#C9A84C]",
        },
        {
          label: "Ticket Médio (a receber)",
          value: formatBRL(cur.avgTicket),
          change: pct(cur.avgTicket, prev.avgTicket),
          icon: TrendingUp,
          color: "text-amber-400",
        },
        {
          label: "Serviços Concluídos",
          value: String(cur.services),
          change: pct(cur.services, prev.services),
          icon: FileText,
          color: "text-blue-400",
        },
      ];

  return (
    <div className="space-y-6">
      <div className={`grid gap-4 ${isBasico ? "sm:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-4"}`}>
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs text-white/40">{c.label}</p>
                <p className="mt-1 font-bebas text-2xl text-white">{c.value}</p>
              </div>
              <div className={`rounded-xl bg-white/[0.03] p-2 ${c.color}`}>
                <c.icon className="h-5 w-5" />
              </div>
            </div>
            {c.change !== 0 && (
              <p className="mt-3 flex items-center gap-1 text-xs">
                <span className={c.change >= 0 ? "text-emerald-400" : "text-[#E30613]"}>
                  {c.change >= 0 ? "▲" : "▼"} {Math.abs(c.change).toFixed(1)}% vs mês passado
                </span>
              </p>
            )}
          </div>
        ))}
      </div>

      {!isBasico && overview.series.length > 0 && (
        <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bebas text-lg tracking-wide text-white">
              Evolução — últimos 6 meses
            </h3>
            <span className="flex items-center gap-1.5 text-xs text-white/40">
              <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
              seu valor por mês
            </span>
          </div>
          <div className="flex h-48 items-end gap-3 sm:gap-6">
            {overview.series.map((p) => {
              const height =
                p.revenue > 0 ? Math.max(8, Math.round((p.revenue / maxSeries) * 75)) : 4;
              return (
                <div
                  key={p.month}
                  className="flex h-full flex-1 flex-col items-center justify-end gap-2"
                >
                  <span className="text-[11px] text-white/60">
                    {p.revenue > 0 ? formatBRL(p.revenue) : "—"}
                  </span>
                  <div
                    className={`w-full rounded-t-lg ${
                      p.revenue > 0
                        ? "bg-gradient-to-b from-[#C9A84C] to-[#C9A84C]/30"
                        : "bg-white/10"
                    }`}
                    style={{ height: `${height}%` }}
                    title={`${p.label}: ${formatBRL(p.revenue)} · ${p.services} serviço(s)`}
                  />
                  <span className="text-[11px] uppercase text-white/40">{p.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
        <h3 className="mb-4 font-bebas text-lg tracking-wide text-white">Ano até agora (YTD)</h3>
        <div className={`grid gap-4 ${isBasico ? "sm:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-4"}`}>
          <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
            <p className="text-xs text-white/40">Já Recebido (ano)</p>
            <p className="mt-1 font-bebas text-2xl text-emerald-400">{formatBRL(overview.ytd.received)}</p>
          </div>
          <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
            <p className="text-xs text-white/40">A Receber (ano)</p>
            <p className="mt-1 font-bebas text-2xl text-[#C9A84C]">{formatBRL(overview.ytd.toReceive)}</p>
          </div>
          {!isBasico && (
            <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
              <p className="text-xs text-white/40">Ticket Médio (ano)</p>
              <p className="mt-1 font-bebas text-2xl text-white">{formatBRL(ytdTicket)}</p>
            </div>
          )}
          <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
            <p className="text-xs text-white/40">Serviços Concluídos</p>
            <p className="mt-1 font-bebas text-2xl text-white">{overview.ytd.services}</p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
        <h3 className="mb-4 font-bebas text-lg tracking-wide text-white">Pendências</h3>
        <div className="flex flex-col gap-4 sm:flex-row">
          <div className="flex-1 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
            <p className="text-xs text-amber-400">Serviços Pendentes</p>
            <p className="mt-1 font-bebas text-2xl text-amber-400">{overview.pending}</p>
          </div>
          <div className="flex-1 rounded-xl border border-[#E30613]/30 bg-[#E30613]/10 p-4">
            <p className="text-xs text-[#E30613]">Em Atraso (7+ dias)</p>
            <p className="mt-1 font-bebas text-2xl text-[#E30613]">{overview.overdue}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function GoalsTab({
  goals,
  month,
  onSaved,
}: {
  goals: GoalsData;
  month: string;
  onSaved: () => void;
}) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-6">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-bebas text-xl tracking-wide text-white">Meta de Receita Mensal</h3>
            <p className="text-sm text-white/40">
              Meta: {formatBRL(goals.revenue_target)} • Economia:{" "}
              {goals.savings_mode === "fixed"
                ? formatBRL(goals.savings_value) + " por OS"
                : goals.savings_value + "%"}
            </p>
          </div>
          <div className="text-right">
            <p className="font-bebas text-2xl text-white">{formatBRL(goals.actual_revenue)}</p>
            <p className="text-sm text-white/40">Realizado este mês</p>
          </div>
        </div>

        <div className="relative h-6 overflow-hidden rounded-full bg-white/5">
          <div
            className={`h-full rounded-full transition-all duration-500 ${
              goals.is_target_met ? "bg-emerald-500" : "bg-[#C9A84C]"
            }`}
            style={{ width: `${Math.min(100, goals.progress_percentage)}%` }}
          />
        </div>
        <div className="mt-2 flex justify-between text-xs text-white/50">
          <span>{goals.progress_percentage}% da meta</span>
          {goals.is_target_met && <span className="text-emerald-400">🎉 Meta atingida!</span>}
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
            <p className="text-xs text-white/40">Economia Projetada</p>
            <p className="mt-1 font-bebas text-2xl text-emerald-400">
              {formatBRL(goals.projected_savings)}
            </p>
          </div>
          <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
            <p className="text-xs text-white/40">Faltam para a Meta</p>
            <p className="mt-1 font-bebas text-2xl text-[#E30613]">
              {formatBRL(goals.missing_to_target)}
            </p>
          </div>
          <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
            <p className="text-xs text-white/40">OS Concluídas</p>
            <p className="mt-1 font-bebas text-2xl text-white">{goals.completed_services}</p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
        <h3 className="mb-4 font-bebas text-lg tracking-wide text-white">Configurar Metas</h3>
        <GoalsForm
          month={month}
          initialTarget={goals.revenue_target}
          initialMode={goals.savings_mode}
          initialValue={goals.savings_value}
          onSaved={onSaved}
        />
      </div>
    </div>
  );
}

function GoalsForm({
  month,
  initialTarget,
  initialMode,
  initialValue,
  onSaved,
}: {
  month: string;
  initialTarget: number;
  initialMode: "percentage" | "fixed";
  initialValue: number;
  onSaved: () => void;
}) {
  const [target, setTarget] = useState(initialTarget);
  const [mode, setMode] = useState<"percentage" | "fixed">(initialMode);
  const [value, setValue] = useState(initialValue);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setTarget(initialTarget);
    setMode(initialMode);
    setValue(initialValue);
  }, [initialTarget, initialMode, initialValue]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/partner/goals", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month,
          revenue_target: target,
          savings_mode: mode,
          savings_value: value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Falha ao salvar");
      toast.success("Metas atualizadas");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar as metas");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <div>
        <label className="mb-1 block text-xs text-white/50">Meta de Receita Mensal (R$)</label>
        <input
          type="number"
          min="0"
          step="100"
          value={target}
          onChange={(e) => setTarget(Number(e.target.value))}
          className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none focus:border-[#C9A84C]/50"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs text-white/50">Modo de economia</label>
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as "percentage" | "fixed")}
          className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none focus:border-[#C9A84C]/50"
        >
          <option value="percentage">Percentual (%)</option>
          <option value="fixed">Valor fixo por OS (R$)</option>
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs text-white/50">
          {mode === "percentage" ? "Percentual de economia (%)" : "Valor por OS (R$)"}
        </label>
        <input
          type="number"
          min="0"
          max={mode === "percentage" ? 100 : undefined}
          step={mode === "percentage" ? 1 : 10}
          value={value}
          onChange={(e) => setValue(Number(e.target.value))}
          className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none focus:border-[#C9A84C]/50"
        />
      </div>
      <div className="flex justify-end sm:col-span-3">
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-2 rounded-xl bg-[#C9A84C] px-6 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Salvar Metas
        </button>
      </div>
    </div>
  );
}

function DetailedTab({ detailed }: { detailed: DetailedItem[] }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/5 bg-white/[0.02]">
      {detailed.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <BarChart3 className="h-12 w-12 text-white/20" />
          <p className="mt-4 text-lg text-white/50">Nenhum serviço no período</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-white/5 bg-white/[0.02]">
                {["OS", "Cliente", "Categoria", "Total", "Seu Valor", "Status", "Concluído em"].map(
                  (h) => (
                    <th
                      key={h}
                      className={`px-4 py-3 text-xs uppercase tracking-wider text-white/40 ${
                        ["Total", "Seu Valor"].includes(h) ? "text-right" : "text-left"
                      }`}
                    >
                      {h}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {detailed.map((d) => (
                <tr key={d.id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3 font-mono text-sm text-white/70">{d.id.slice(0, 8)}</td>
                  <td className="px-4 py-3 text-sm text-white">{d.client_name}</td>
                  <td className="px-4 py-3 text-sm text-white/60">{d.category ?? "—"}</td>
                  <td className="px-4 py-3 text-right text-sm text-white">{formatBRL(d.total)}</td>
                  <td className="px-4 py-3 text-right text-sm text-white">{formatBRL(d.partner_value)}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-white/70">
                      {d.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-sm text-white/50">
                    {d.completed_at ? format(new Date(d.completed_at), "dd/MM/yyyy") : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ExportTab({
  detailed,
  onExport,
}: {
  detailed: DetailedItem[];
  onExport: (fmt: "csv" | "json") => void;
}) {
  return (
    <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-8 text-center">
      <Download className="mx-auto h-16 w-16 text-white/20" />
      <h3 className="mt-4 font-bebas text-xl tracking-wide text-white">Exportar Dados</h3>
      <p className="mx-auto mt-2 max-w-md text-white/50">
        Baixe seu faturamento detalhado em CSV (para Excel) ou JSON (para integração).
      </p>
      <div className="mt-6 flex flex-col items-center justify-center gap-4 sm:flex-row">
        <button
          onClick={() => onExport("csv")}
          disabled={!detailed.length}
          className="flex items-center justify-center gap-2 rounded-xl border border-white/5 bg-white/[0.03] px-6 py-3 text-sm font-medium text-white hover:border-[#C9A84C]/50 hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-30"
        >
          <FileText className="h-4 w-4" />
          Exportar CSV
        </button>
        <button
          onClick={() => onExport("json")}
          disabled={!detailed.length}
          className="flex items-center justify-center gap-2 rounded-xl border border-white/5 bg-white/[0.03] px-6 py-3 text-sm font-medium text-white hover:border-[#C9A84C]/50 hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-30"
        >
          <FileText className="h-4 w-4" />
          Exportar JSON
        </button>
      </div>
      {detailed.length > 0 && (
        <p className="mt-4 text-xs text-white/40">
          {detailed.length} registros disponíveis para exportação
        </p>
      )}
    </div>
  );
}
