"use client";

import { usePartnerPlan } from "@/hooks/usePartnerPlan";
import { formatBRL } from "@/lib/partner-utils";
import {
    ArrowLeft,
    CheckCircle2,
    Crown,
    Download,
    Eye,
    FileText,
    Loader2,
    Lock,
    Settings2,
    Wrench,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

interface ServiceOrder {
  id: string;
  client_name: string;
  category: string | null;
  total: number | null;
  completed_at: string | null;
}

export default function GarantiaPage() {
  const { allowsPhotos, isBasico, loading: planLoading } = usePartnerPlan();
  const [orders, setOrders] = useState<ServiceOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/partner/service-orders?status=completed&limit=50", {
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Falha ao carregar OS");
        const data = await res.json();
        if (active) setOrders(data.services ?? []);
      } catch {
        if (active) toast.error("Não foi possível carregar as OS concluídas");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleGenerate = async (soId: string) => {
    setGenerating(soId);
    try {
      const res = await fetch("/api/partner/warranty/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service_order_id: soId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Falha ao gerar PDF");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `garantia_${soId.slice(0, 8)}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("PDF de garantia gerado!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível gerar o PDF");
    } finally {
      setGenerating(null);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex items-center gap-4">
        <Link
          href="/parceiro/dashboard"
          className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="font-bebas text-3xl tracking-wide text-white">Garantia</h1>
          <p className="mt-1 text-sm text-white/40">
            Gere o termo de garantia em PDF das suas ordens de serviço concluídas
          </p>
        </div>
      </div>

      {/* Acesso ao template */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-[#C9A84C]/10 p-2 text-[#C9A84C]">
              <Settings2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-medium text-white">Template do PDF</h2>
              <p className="text-xs text-white/40">
                Logo, dados da empresa, termos e validade
              </p>
            </div>
          </div>
          <Link
            href="/parceiro/garantia/template"
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/[0.05]"
          >
            {allowsPhotos ? "Editar template" : "Ver template (bloqueado)"}
            {!allowsPhotos && <Lock className="h-3.5 w-3.5" />}
          </Link>
        </div>

        <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-[#C9A84C]/10 p-2 text-[#C9A84C]">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-medium text-white">Como funciona</h2>
              <p className="text-xs text-white/40">
                Disponível para OS concluídas do seu fichário
              </p>
            </div>
          </div>
          <p className="mt-3 text-xs text-white/50">
            Selecione uma OS concluída abaixo para visualizar ou baixar o termo de garantia.
          </p>
        </div>
      </div>

      {/* Bloqueio por plano */}
      {!planLoading && !allowsPhotos && (
        <div className="rounded-2xl border border-[#C9A84C]/30 bg-[#C9A84C]/10 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Crown className="mt-0.5 h-5 w-5 text-[#C9A84C]" />
              <div>
                <p className="font-medium text-white">Recurso do plano Premium</p>
                <p className="mt-0.5 text-sm text-white/60">
                  Garantia em PDF e fotos na OS estão disponíveis nos planos Premium e Cortesia.
                  {isBasico ? " Faça upgrade para liberar." : ""}
                </p>
              </div>
            </div>
            <Link
              href="/parceiro/planos"
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-4 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90"
            >
              <Crown className="h-4 w-4" />
              Ver planos
            </Link>
          </div>
        </div>
      )}

      {/* Lista de OS concluídas */}
      <div className="rounded-2xl border border-white/5 bg-white/[0.02]">
        <div className="flex items-center justify-between border-b border-white/5 p-5">
          <div>
            <h2 className="font-bebas text-xl tracking-wide text-white">OS concluídas</h2>
            <p className="text-xs text-white/40">
              {orders.length} ordem{orders.length !== 1 ? "s" : ""} disponível{orders.length !== 1 ? "eis" : ""}
            </p>
          </div>
          <Link
            href="/parceiro/servicos"
            className="flex items-center gap-2 text-xs text-[#C9A84C] hover:underline"
          >
            <Wrench className="h-3.5 w-3.5" />
            Ver serviços
          </Link>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-7 w-7 animate-spin text-[#C9A84C]" />
          </div>
        ) : orders.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <FileText className="h-10 w-10 text-white/20" />
            <p className="mt-3 text-sm text-white/50">
              Nenhuma OS concluída ainda.
            </p>
            <p className="mt-1 text-xs text-white/30">
              Conclua um serviço para liberar a garantia.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-white/5">
            {orders.map((o) => (
              <li
                key={o.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-white">{o.client_name}</p>
                  <p className="mt-0.5 text-xs text-white/40">
                    {o.category || "Serviço"} · OS #{o.id.slice(0, 8)}
                    {o.completed_at
                      ? ` · ${new Date(o.completed_at).toLocaleDateString("pt-BR")}`
                      : ""}
                  </p>
                  {o.total != null && (
                    <p className="mt-0.5 text-xs text-[#C9A84C]">{formatBRL(o.total)}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    href={`/parceiro/garantia/preview?so_id=${o.id}`}
                    className="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-white/70 transition-colors hover:bg-white/[0.05]"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Preview
                  </Link>
                  <button
                    onClick={() => handleGenerate(o.id)}
                    disabled={!allowsPhotos || generating === o.id}
                    title={!allowsPhotos ? "Disponível no plano Premium" : undefined}
                    className="flex items-center gap-1.5 rounded-lg bg-[#C9A84C] px-3 py-2 text-xs font-semibold text-black transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {generating === o.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : allowsPhotos ? (
                      <Download className="h-3.5 w-3.5" />
                    ) : (
                      <Lock className="h-3.5 w-3.5" />
                    )}
                    Gerar PDF
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {allowsPhotos && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-3 text-xs text-emerald-300/80">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          Seu plano libera garantia em PDF. Personalize o template para deixar o documento com a sua marca.
        </div>
      )}
    </div>
  );
}
