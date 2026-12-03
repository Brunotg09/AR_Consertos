import { AlertTriangle, Bug, Database, ShieldCheck } from "lucide-react";
import type { OwnerHealth } from "@/lib/owner-health";

function formatDate(value: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR");
}

export function OwnerIntegrationsPanel({ health }: { health: OwnerHealth | null }) {
  if (!health) {
    return (
      <section className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-6">
        <div className="flex items-center gap-2 text-sm text-white/40">
          <AlertTriangle className="h-4 w-4 text-amber-400" />
          Não foi possível consultar as integrações. O restante do Painel continua disponível.
        </div>
      </section>
    );
  }

  return (
    <section className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bug className="h-5 w-5 text-red-400" />
              <h2 className="font-semibold text-white">Sentry</h2>
            </div>
            <span className={`text-xs ${health.sentry.available ? "text-green-400" : "text-amber-400"}`}>
              {health.sentry.available ? "Disponível" : "Indisponível"}
            </span>
          </div>
          <p className="mt-2 text-xs text-white/40">Retenção gratuita: {health.sentry.retentionDays} dias</p>
          <p className="mt-3 text-sm text-white/60">{health.sentry.issues.length} erro(s) recente(s) não resolvido(s)</p>
        </div>

        <div className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 text-cyan-400" />
              <h2 className="font-semibold text-white">Grafana Cloud</h2>
            </div>
            <span className={`text-xs ${health.grafana.available ? "text-green-400" : "text-amber-400"}`}>
              {health.grafana.available ? "Disponível" : "Indisponível"}
            </span>
          </div>
          <p className="mt-2 text-xs text-white/40">Retenção gratuita: {health.grafana.retentionDays} dias</p>
          <p className="mt-3 text-sm text-white/60">{health.grafana.logs.length} log(s) recente(s)</p>
        </div>
      </div>

      {(!health.sentry.available || !health.grafana.available) && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-400/10 bg-amber-400/5 p-3 text-xs text-amber-200/70">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Uma ou mais integrações não estão configuradas ou estão fora do ar. Financeiro e eventos locais continuam funcionando.
        </div>
      )}

      {health.sentry.issues.length > 0 && (
        <div className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5">
          <h3 className="mb-4 flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-red-400" />
            Erros recentes no Sentry
          </h3>
          <div className="space-y-2">
            {health.sentry.issues.slice(0, 5).map((issue) => (
              <a
                key={issue.id}
                href={issue.permalink || undefined}
                target="_blank"
                rel="noreferrer"
                className="block rounded-xl bg-white/[0.02] p-3 transition hover:bg-white/[0.04]"
              >
                <p className="text-sm text-white">{issue.title}</p>
                <p className="mt-1 text-xs text-white/40">
                  {issue.level} · {issue.count} ocorrência(s) · {formatDate(issue.lastSeen)}
                </p>
              </a>
            ))}
          </div>
        </div>
      )}

      {health.grafana.logs.length > 0 && (
        <div className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5">
          <h3 className="mb-4 text-sm font-semibold text-white">Logs recentes no Grafana</h3>
          <div className="space-y-2">
            {health.grafana.logs.slice(0, 5).map((log, index) => (
              <div key={`${log.time}-${index}`} className="rounded-xl bg-white/[0.02] p-3">
                <p className="text-sm text-white">{log.message}</p>
                <p className="mt-1 text-xs text-white/40">{log.level} · {log.source} · {formatDate(log.time)}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
