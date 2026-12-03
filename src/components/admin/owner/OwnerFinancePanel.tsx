"use client";

import { useState } from "react";
import { RefreshCw, TrendingUp } from "lucide-react";
import type { OwnerFinance } from "@/lib/owner-finance";
import { formatBRL } from "@/lib/partner-utils";

interface OwnerFinancePanelProps {
  finance: OwnerFinance | null;
  loading?: boolean;
  onRefresh: (period?: string) => void | Promise<void>;
}

function monthOptions() {
  const current = new Date();
  const previous = new Date(current.getFullYear(), current.getMonth() - 1, 1);
  return [
    { value: current.toISOString().slice(0, 7), label: "Mês atual" },
    { value: previous.toISOString().slice(0, 7), label: "Mês anterior" },
  ];
}

export function OwnerFinancePanel({ finance, loading = false, onRefresh }: OwnerFinancePanelProps) {
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [busy, setBusy] = useState(false);

  const changePeriod = async (next: string) => {
    setPeriod(next);
    setBusy(true);
    await onRefresh(next);
    setBusy(false);
  };

  const refresh = async () => {
    setBusy(true);
    await onRefresh(period);
    setBusy(false);
  };

  return (
    <section className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-6">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-400/10">
            <TrendingUp className="h-5 w-5 text-green-400" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Financeiro por parceiro</h2>
            <p className="text-xs text-white/40">Receita líquida e valores individuais</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={period}
            onChange={(event) => void changePeriod(event.target.value)}
            disabled={busy || loading}
            className="rounded-lg border border-white/[0.08] bg-[#171717] px-3 py-2 text-sm text-white"
          >
            {monthOptions().map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy || loading}
            className="rounded-lg border border-white/[0.08] p-2 text-white/60 transition hover:text-white disabled:opacity-40"
            aria-label="Atualizar financeiro"
          >
            <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="mb-5 rounded-xl border border-green-400/10 bg-green-400/5 p-4">
        <p className="text-xs text-white/40">Receita líquida no período</p>
        <p className="mt-1 text-3xl font-bold text-green-400">{formatBRL(finance?.totalRevenue ?? 0)}</p>
      </div>

      {!finance || finance.partnerRows.length === 0 ? (
        <p className="text-sm text-white/40">Nenhuma assinatura encontrada neste período.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="text-xs uppercase text-white/40">
              <tr>
                <th className="pb-3">Parceiro</th>
                <th className="pb-3">Plano</th>
                <th className="pb-3">Valor mensal</th>
                <th className="pb-3">Status</th>
                <th className="pb-3">Aprovado</th>
                <th className="pb-3">Estornos</th>
                <th className="pb-3">Líquido</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {finance.partnerRows.map((row) => (
                <tr key={`${row.partner_id}-${row.plan_name}`} className="text-white/80">
                  <td className="py-3 font-medium text-white">{row.partner_name}</td>
                  <td className="py-3">{row.plan_name}</td>
                  <td className="py-3">{formatBRL(row.monthly_value)}</td>
                  <td className="py-3">{row.status}</td>
                  <td className="py-3 text-green-400">{formatBRL(row.approved)}</td>
                  <td className="py-3 text-amber-400">{formatBRL(row.refunded + row.chargeback)}</td>
                  <td className="py-3 font-semibold text-white">{formatBRL(row.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
