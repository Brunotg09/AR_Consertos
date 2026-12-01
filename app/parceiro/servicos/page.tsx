"use client";

import { usePartnerPlan } from "@/hooks/usePartnerPlan";
import { formatBRL, SO_STATUS_LABELS } from "@/lib/partner-utils";
import { cn } from "@/lib/utils";
import {
  Calendar,
  ChevronRight,
  Crown,
  FileText,
  Loader2,
  MapPin,
  Plus,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

interface PartnerServiceRow {
  id: string;
  is_ficha_only: boolean;
  category: string | null;
  equipment_type: string | null;
  equipment_brand: string | null;
  equipment_model: string | null;
  client_name: string;
  address: string | null;
  scheduled_date: string | null;
  status: string;
  total: number | null;
  partner_value: number | null;
  completed_at: string | null;
  ficha?: { id: string; status?: string; service_order_id?: string | null } | null;
}

const FILTERS = [
  { value: "all", label: "Todos" },
  { value: "active", label: "Ativos" },
  { value: "completed", label: "Concluídos" },
] as const;

const FICHARIO_STATUS_LABELS: Record<string, string> = {
  aberta: "Aberta",
  agendada: "Agendada",
  em_andamento: "Em andamento",
  concluida: "Concluída",
  cancelada: "Cancelada",
};

export default function ParceiroServicos() {
  const { limits, plan, isBasico } = usePartnerPlan();
  const [services, setServices] = useState<PartnerServiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("all");

  const fetchServices = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (filter !== "all") params.set("status", filter);
      const res = await fetch(`/api/partner/service-orders?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Falha ao carregar serviços");
      const data = await res.json();
      setServices(data.services ?? []);
    } catch {
      toast.error("Não foi possível carregar os serviços");
      setServices([]);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    fetchServices();
  }, [fetchServices]);

  const activeCount = services.filter((s) =>
    (s.is_ficha_only || s.ficha) &&
    ["accepted", "in_progress", "em_andamento", "scheduled", "aberta", "agendada"].includes(
      s.status
    )
  ).length;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-bebas text-4xl tracking-wide text-white">Meus Serviços</h1>
          <p className="mt-1 text-sm text-white/40">
            Fichário e ordens de serviço em um só lugar: cadastre, agende e acompanhe
          </p>
        </div>
        <Link
          href="/parceiro/servicos/novo"
          className="flex items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90"
        >
          <Plus className="h-4 w-4" />
          Novo Serviço
        </Link>
      </div>

      {/* Resumo do plano / limite */}
      <div className="flex flex-col gap-2 rounded-xl border border-white/5 bg-white/[0.02] p-3 text-xs text-white/50 sm:flex-row sm:items-center sm:justify-between">
        <span>
          Plano <span className="font-medium text-white">{plan.name}</span> ·{" "}
          {limits.maxActiveFichas < 0
            ? "serviços ativos ilimitados"
            : `${activeCount}/${limits.maxActiveFichas} serviços ativos`}
        </span>
        {isBasico && (
          <Link
            href="/parceiro/planos"
            className="inline-flex items-center gap-1 text-[#C9A84C] hover:underline"
          >
            <Crown className="h-3 w-3" />
            Liberar mais serviços e recursos
          </Link>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            onClick={() => setFilter(f.value)}
            className={cn(
              "rounded-xl px-4 py-2 text-sm font-medium transition-colors",
              filter === f.value
                ? "bg-[#E30613] text-white"
                : "border border-white/10 text-white/60 hover:bg-white/[0.04]"
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
        </div>
      ) : services.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] py-16 text-center">
          <Wrench className="mx-auto mb-4 h-10 w-10 text-white/20" />
          <p className="text-white/50">Nenhum serviço encontrado.</p>
          <Link
            href="/parceiro/servicos/novo"
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-white/10 px-5 py-2.5 text-sm font-medium text-white/70 transition-colors hover:bg-white/[0.04]"
          >
            <Plus className="h-4 w-4" />
            Criar meu primeiro serviço
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {services.map((s) => {
            const href = s.is_ficha_only
              ? s.ficha?.service_order_id
                ? `/parceiro/servicos/${s.ficha.service_order_id}`
                : `/parceiro/servicos`
              : `/parceiro/servicos/${s.id}`;
            const isOferta = !s.is_ficha_only && !s.ficha && ["offered", "accepted"].includes(s.status);
            const label =
              s.status === "completed"
                ? "Concluído"
                : s.is_ficha_only
                  ? FICHARIO_STATUS_LABELS[s.status] || s.status
                  : SO_STATUS_LABELS[s.status] || s.status;

            return (
              <Link
                key={`${s.is_ficha_only ? "ficha" : "os"}-${s.id}`}
                href={href}
                className="block rounded-2xl border border-white/10 bg-white/[0.02] p-5 transition-colors hover:bg-white/[0.04]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-white">
                        {s.equipment_type || s.category || "Serviço"}
                      </p>
                      {s.is_ficha_only && (
                        <span className="rounded-full border border-purple-500/30 bg-purple-500/15 px-2 py-0.5 text-[10px] font-medium text-purple-300">
                          Ficha
                        </span>
                      )}
                      {isOferta && (
                        <span className="rounded-full border border-[#C9A84C]/40 bg-[#C9A84C]/10 px-2 py-0.5 text-[10px] font-medium text-[#C9A84C]">
                          Oferta
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-white/50">{s.client_name}</p>
                    {s.equipment_brand && (
                      <p className="mt-0.5 text-xs text-white/40">
                        {[s.equipment_brand, s.equipment_model].filter(Boolean).join(" ")}
                      </p>
                    )}
                    {s.address && (
                      <p className="mt-1 flex items-start gap-1 text-xs text-white/40 cursor-pointer hover:text-[#C9A84C] transition-colors"
                        onClick={() => window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(s.address ?? "")}`, "_blank")}>
                        <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
                        <span className="truncate">{s.address}</span>
                      </p>
                    )}
                    {s.scheduled_date && (
                      <p className="mt-1 flex items-center gap-1 text-xs text-white/40">
                        <Calendar className="h-3 w-3" />
                        {new Date(s.scheduled_date).toLocaleString("pt-BR")}
                      </p>
                    )}
                  </div>
                  <div className="shrink-0 text-right">
                    <span
                      className={cn(
                        "rounded-full px-3 py-1 text-xs font-medium",
                        s.status === "completed" || s.status === "concluida"
                          ? "bg-green-500/10 text-green-400"
                          : ["in_progress", "em_andamento"].includes(s.status)
                            ? "bg-blue-500/10 text-blue-400"
                            : "bg-yellow-500/10 text-yellow-400"
                      )}
                    >
                      {label}
                    </span>
                    {s.total != null && (
                      <p className="mt-2 font-bebas text-xl text-white">
                        {formatBRL(s.total)}
                      </p>
                    )}
                    {s.partner_value != null && s.total != null && (
                      <p className="text-xs text-emerald-400">
                        seu valor {formatBRL(s.partner_value)}
                      </p>
                    )}
                  </div>
                </div>

                {!s.is_ficha_only && s.ficha?.id && (
                  <p className="mt-3 flex items-center gap-1 border-t border-white/5 pt-3 text-xs text-white/35">
                    <FileText className="h-3 w-3" />
                    Ficha vinculada
                    <ChevronRight className="h-3 w-3" />
                  </p>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
