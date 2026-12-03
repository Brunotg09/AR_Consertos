"use client";

import { useEffect, useState } from "react";
import { supabase, getSessionSafe } from "@/lib/supabase";
import { PushTestButton } from "@/components/admin/PushTestButton";
import { OwnerOverviewCards } from "@/components/admin/owner/OwnerOverviewCards";
import { OwnerFinancePanel } from "@/components/admin/owner/OwnerFinancePanel";
import { OwnerEventsPanel } from "@/components/admin/owner/OwnerEventsPanel";
import { OwnerIntegrationsPanel } from "@/components/admin/owner/OwnerIntegrationsPanel";
import { useOwnerPainel } from "@/hooks/useOwnerPainel";
import { toast } from "sonner";
import {
  Bell,
  Building2,
  Database,
  FileText,
  Package,
  RefreshCw,
  Settings,
  Shield,
} from "lucide-react";

function OwnerPainelContent() {
  const { loading, error, data, refresh, loadFinance, setEvents } = useOwnerPainel();

  const resolveEvent = async (id: string) => {
    const res = await fetch(`/api/admin/owner/events/${id}/resolve`, { method: "POST" });
    if (!res.ok) {
      toast.error("Não foi possível resolver o evento.");
      return;
    }
    setEvents((current) => current.map((event) => (
      event.id === id
        ? { ...event, status: "resolved", resolvedAt: new Date().toISOString() }
        : event
    )));
    toast.success("Evento marcado como resolvido.");
  };

  if (loading && !data.overview) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#E30613] border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#E30613]/15">
            <Settings className="h-7 w-7 text-[#E30613]" />
          </div>
          <div>
            <h1 className="font-bebas text-3xl tracking-wide text-white sm:text-4xl">
              PAINEL DO SISTEMA
            </h1>
            <p className="text-sm text-white/40">Controle total — acesso restrito ao proprietário</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="flex items-center gap-2 self-start rounded-xl border border-white/[0.08] px-4 py-2 text-sm text-white/60 transition hover:text-white disabled:opacity-40"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-200/80">
          {error}
        </div>
      )}

      {data.overview && <OwnerOverviewCards stats={data.overview.stats} />}

      <OwnerFinancePanel
        finance={data.overview?.finance ?? null}
        loading={loading}
        onRefresh={loadFinance}
      />

      <OwnerIntegrationsPanel health={data.health} />

      <OwnerEventsPanel
        events={data.events}
        loading={loading}
        onResolve={(id) => void resolveEvent(id)}
        onRefresh={refresh}
      />

      <div className="rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-6">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/10">
            <Bell className="h-5 w-5 text-amber-400" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Teste de Notificações Push</h2>
            <p className="text-xs text-white/40">
              Envia notificação push para todos os dispositivos de admin simultaneamente
            </p>
          </div>
        </div>

        <PushTestButton />

        <div className="mt-4 space-y-1 rounded-xl bg-white/[0.02] p-4 text-xs text-white/40">
          <p><strong>Como testar:</strong></p>
          <p>1. Abra o painel em pelo menos 2 dispositivos (PC + celular)</p>
          <p>2. Permita notificações em ambos (ícone de cadeado na barra)</p>
          <p>3. Clique no botão de teste — todos devem receber</p>
          <p>4. Funciona em segundo plano (app fechado / aba minimizada)</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <QuickAction href="/private/dashboard" icon={Database} label="Dashboard" description="Visão geral do sistema" />
        <QuickAction href="/private/relatorios" icon={FileText} label="Relatórios" description="Auditorias e métricas" />
        <QuickAction href="/private/parceiros" icon={Building2} label="Parceiros" description="Gestão de parceiros" />
        <QuickAction href="/private/estoque" icon={Package} label="Estoque" description="Controle de produtos" />
      </div>
    </div>
  );
}

export default function PainelPage() {
  const [authorized, setAuthorized] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data: { session } } = await getSessionSafe();
        if (!session) {
          if (active) setAuthorized(false);
          return;
        }
        // Ocultação de UI apenas. Toda a segurança é feita pelas APIs owner-only.
        const { data, error } = await supabase.rpc("is_owner");
        if (active) setAuthorized(data === true && !error);
      } catch {
        if (active) setAuthorized(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (authorized === null) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#E30613] border-t-transparent" />
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-center">
          <Shield className="mx-auto mb-4 h-16 w-16 text-[#E30613]/30" />
          <h1 className="font-bebas text-3xl text-white">ACESSO RESTRITO</h1>
          <p className="mt-2 text-sm text-white/50">Esta área é exclusiva do proprietário do sistema.</p>
        </div>
      </div>
    );
  }

  return <OwnerPainelContent />;
}

function QuickAction({
  href,
  icon: Icon,
  label,
  description,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  description: string;
}) {
  return (
    <a
      href={href}
      className="group rounded-2xl border border-white/[0.06] bg-[#0f0f0f] p-5 transition-all hover:border-[#E30613]/30 hover:bg-[#E30613]/5"
    >
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-white/[0.04] transition-colors group-hover:bg-[#E30613]/15">
        <Icon className="h-5 w-5 text-white/60 transition-colors group-hover:text-[#E30613]" />
      </div>
      <div className="font-semibold text-white">{label}</div>
      <div className="mt-1 text-xs text-white/40">{description}</div>
    </a>
  );
}
