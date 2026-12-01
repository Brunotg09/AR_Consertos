"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Download,
  Loader2,
  AlertCircle,
  FileText,
  Crown,
} from "lucide-react";
import { toast } from "sonner";
import { usePartnerPlan } from "@/hooks/usePartnerPlan";

export default function GarantiaPreviewPage() {
  const { allowsPhotos, loading: planLoading } = usePartnerPlan();
  const [soId, setSoId] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setSoId(params.get("so_id"));
  }, []);

  useEffect(() => {
    if (!soId) return;
    let active = true;
    let objectUrl: string | null = null;

    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/partner/warranty/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ service_order_id: soId }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Não foi possível gerar o PDF");
        }
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (active) setPdfUrl(objectUrl);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "Erro ao gerar PDF");
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [soId]);

  const handleDownload = () => {
    if (!pdfUrl || !soId) return;
    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = `garantia_${soId.slice(0, 8)}.pdf`;
    a.click();
    toast.success("Download iniciado");
  };

  if (!soId && !loading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <AlertCircle className="h-12 w-12 text-white/20" />
        <p className="mt-4 text-lg text-white/50">Nenhuma OS informada</p>
        <Link href="/parceiro/garantia" className="mt-4 text-[#C9A84C] hover:underline">
          Voltar para Garantia
        </Link>
      </div>
    );
  }

  if (!planLoading && !allowsPhotos) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 py-10 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#C9A84C]/10 text-[#C9A84C]">
          <Crown className="h-8 w-8" />
        </div>
        <h1 className="font-bebas text-3xl tracking-wide text-white">Preview da Garantia</h1>
        <p className="text-sm text-white/50">
          A garantia em PDF está disponível nos planos Premium e Cortesia.
        </p>
        <Link
          href="/parceiro/planos"
          className="inline-flex items-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2.5 text-sm font-semibold text-black hover:opacity-90"
        >
          <Crown className="h-4 w-4" />
          Fazer upgrade
        </Link>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-3 border-b border-white/5 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <Link
            href="/parceiro/garantia"
            className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="font-bebas text-2xl tracking-wide text-white">Preview da Garantia</h1>
            <p className="text-xs text-white/40">OS #{soId?.slice(0, 8)}</p>
          </div>
        </div>
        <button
          onClick={handleDownload}
          disabled={!pdfUrl}
          className="flex items-center justify-center gap-2 rounded-xl bg-[#C9A84C] px-4 py-2 text-sm font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Download className="h-4 w-4" />
          Baixar PDF
        </button>
      </div>

      <div className="flex-1 py-4">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
            <p className="mt-4 text-sm text-white/50">Gerando pré-visualização...</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <AlertCircle className="h-10 w-10 text-[#E30613]" />
            <p className="mt-4 text-sm text-white/60">{error}</p>
            <Link href="/parceiro/garantia" className="mt-4 text-[#C9A84C] hover:underline">
              Voltar
            </Link>
          </div>
        ) : pdfUrl ? (
          <div className="mx-auto max-w-3xl">
            <iframe
              src={pdfUrl}
              className="min-h-[80vh] w-full rounded-xl border border-white/10 bg-white shadow-2xl"
              title="Preview da Garantia"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <FileText className="h-10 w-10 text-white/20" />
            <p className="mt-3 text-sm text-white/40">Nenhum PDF gerado.</p>
          </div>
        )}
      </div>
    </div>
  );
}
