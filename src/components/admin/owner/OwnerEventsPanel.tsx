"use client";

import { useMemo, useState } from "react";
import { Activity, CheckCircle2, RefreshCw } from "lucide-react";
import type { SystemEventRow } from "@/lib/system-event-store";

interface OwnerEventsPanelProps {
  events: SystemEventRow[];
  loading?: boolean;
  onResolve: (id: string) => void;
  onRefresh: () => void | Promise<void>;
}

const severityStyle: Record<string, string> = {
  info: "bg-blue-400/10 text-blue-400",
  warning: "bg-amber-400/10 text-amber-400",
  error: "bg-orange-400/10 text-orange-400",
  critical: "bg-red-400/10 text-red-400",
};

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR");
}

export function OwnerEventsPanel({ events, loading = false, onResolve, onRefresh }: OwnerEventsPanelProps) {
  const [status, setStatus] = useState<"all" | "open" | "resolved">("open");
  const [severity, setSeverity] = useState<"all" | "info" | "warning" | "error" | "critical">("all");

  const filtered = useMemo(() => events.filter((event) => {
    if (status !== "all" && event.status !== status) return false;
    if (severity !== "all" && event.severity !== severity) return false;
    return true;
  }), [events, severity, status]);

  return (
    <section className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-6">
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-red-400/10">
            <Activity className="h-5 w-5 text-red-400" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Eventos do sistema</h2>
            <p className="text-xs text-white/40">Erros capturados no servidor</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void onRefresh()}
          disabled={loading}
          className="self-start rounded-lg border border-white/[0.08] p-2 text-white/60 transition hover:text-white disabled:opacity-40"
          aria-label="Atualizar eventos"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="rounded-lg border border-white/[0.08] bg-[#171717] px-3 py-2 text-sm text-white">
          <option value="all">Todos os status</option>
          <option value="open">Abertos</option>
          <option value="resolved">Resolvidos</option>
        </select>
        <select value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)} className="rounded-lg border border-white/[0.08] bg-[#171717] px-3 py-2 text-sm text-white">
          <option value="all">Todas as severidades</option>
          <option value="critical">Críticos</option>
          <option value="error">Erros</option>
          <option value="warning">Avisos</option>
          <option value="info">Informações</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl bg-white/[0.02] p-4 text-sm text-white/40">
          <CheckCircle2 className="h-4 w-4 text-green-400" />
          Nenhum evento encontrado com estes filtros.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((event) => (
            <article key={event.id} className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${severityStyle[event.severity] ?? severityStyle.info}`}>
                      {event.severity}
                    </span>
                    <span className="text-xs text-white/40">{event.source}</span>
                    {event.route && <code className="text-xs text-white/40">{event.route}</code>}
                  </div>
                  <p className="mt-2 text-sm text-white">{event.message}</p>
                  <p className="mt-1 text-xs text-white/30">{formatDate(event.occurredAt)}</p>
                  {event.context && Object.keys(event.context).length > 0 && (
                    <pre className="mt-2 max-h-24 overflow-auto rounded-lg bg-black/30 p-2 text-xs text-white/40">
                      {JSON.stringify(event.context, null, 2)}
                    </pre>
                  )}
                </div>
                {event.status === "open" && (
                  <button
                    type="button"
                    onClick={() => onResolve(event.id)}
                    className="shrink-0 rounded-lg border border-green-400/20 bg-green-400/10 px-3 py-2 text-xs font-semibold text-green-400 transition hover:bg-green-400/20"
                  >
                    Marcar como resolvido
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
