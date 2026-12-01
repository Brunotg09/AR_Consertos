"use client";

import { usePartnerPlan } from "@/hooks/usePartnerPlan";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Crown,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Save,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";

interface WarrantyTemplate {
  id: string;
  partner_id: string;
  logo_url: string | null;
  company_name: string | null;
  company_cnpj: string | null;
  company_phone: string | null;
  company_email: string | null;
  company_address: string | null;
  warranty_title: string | null;
  warranty_intro: string | null;
  warranty_terms: string | null;
  warranty_exclusions: string | null;
  footer_text: string | null;
  validity_days: number;
  primary_color: string | null;
  secondary_color: string | null;
  show_qr_code: boolean;
}

type Editable = Omit<WarrantyTemplate, "id" | "partner_id">;

const defaultTemplate: Editable = {
  logo_url: null,
  company_name: "",
  company_cnpj: "",
  company_phone: "",
  company_email: "",
  company_address: "",
  warranty_title: "TERMO DE GARANTIA",
  warranty_intro:
    "Esta garantia cobre defeitos de fabricação e mão de obra pelo prazo indicado abaixo, contados da data de conclusão do serviço.",
  warranty_terms:
    "1. A garantia é válida por 90 dias a partir da data do serviço.\n2. Não cobre danos por mau uso, acidentes, quedas, contato com água ou alterações por terceiros.\n3. A garantia é intransferível e válida mediante apresentação deste termo.",
  warranty_exclusions:
    "Não estão cobertos: danos por mau uso, queda, água, alterações no equipamento por terceiros ou fenômenos da natureza.",
  footer_text: "AR Consertos - Qualidade e Confiança",
  validity_days: 90,
  primary_color: "#C9A84C",
  secondary_color: "#E30613",
  show_qr_code: true,
};

export default function GarantiaTemplatePage() {
  const { allowsPhotos, loading: planLoading } = usePartnerPlan();
  const [template, setTemplate] = useState<Editable>(defaultTemplate);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/partner/warranty/template", { cache: "no-store" });
        if (!res.ok) throw new Error("Falha ao carregar");
        const data = await res.json();
        if (!active) return;
        setTemplate({
          logo_url: data.logo_url ?? null,
          company_name: data.company_name ?? "",
          company_cnpj: data.company_cnpj ?? "",
          company_phone: data.company_phone ?? "",
          company_email: data.company_email ?? "",
          company_address: data.company_address ?? "",
          warranty_title: data.warranty_title ?? "TERMO DE GARANTIA",
          warranty_intro: data.warranty_intro ?? "",
          warranty_terms: data.warranty_terms ?? "",
          warranty_exclusions: data.warranty_exclusions ?? "",
          footer_text: data.footer_text ?? "",
          validity_days: Number(data.validity_days ?? 90),
          primary_color: data.primary_color ?? "#C9A84C",
          secondary_color: data.secondary_color ?? "#E30613",
          show_qr_code: data.show_qr_code ?? true,
        });
      } catch {
        toast.error("Não foi possível carregar o template");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleChange = <K extends keyof Editable>(field: K, value: Editable[K]) => {
    setTemplate((prev) => ({ ...prev, [field]: value }));
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Apenas imagens são permitidas");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Imagem deve ter no máximo 2MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => handleChange("logo_url", reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/partner/warranty/template", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...template,
          company_email: template.company_email || "",
          company_cnpj: (template.company_cnpj || "").replace(/\D/g, ""),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Falha ao salvar");
      toast.success("Template salvo com sucesso");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar o template");
    } finally {
      setSaving(false);
    }
  };

  if (loading || planLoading) {
    return (
      <div className="flex flex-1 items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
      </div>
    );
  }

  if (!allowsPhotos) {
    return (
      <div className="mx-auto max-w-2xl space-y-6 py-10 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#C9A84C]/10 text-[#C9A84C]">
          <Lock className="h-8 w-8" />
        </div>
        <div>
          <h1 className="font-bebas text-3xl tracking-wide text-white">
            Template de Garantia
          </h1>
          <p className="mt-2 text-sm text-white/50">
            Personalizar o template e gerar garantia em PDF é um recurso dos planos
            Premium e Cortesia.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/parceiro/planos"
            className="inline-flex items-center gap-2 rounded-xl bg-[#C9A84C] px-5 py-2.5 text-sm font-semibold text-black hover:opacity-90"
          >
            <Crown className="h-4 w-4" />
            Fazer upgrade
          </Link>
          <Link
            href="/parceiro/garantia"
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-5 py-2.5 text-sm font-medium text-white/70 hover:bg-white/[0.04]"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <Link
            href="/parceiro/garantia"
            className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="font-bebas text-3xl tracking-wide text-white">Template de Garantia</h1>
            <p className="mt-1 text-sm text-white/40">Personalize o PDF de garantia dos seus clientes</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowPreview((v) => !v)}
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2 text-sm font-medium text-white/70 transition-colors hover:bg-white/[0.05]"
          >
            {showPreview ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            {showPreview ? "Ocultar Preview" : "Ver Preview"}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-2 rounded-xl bg-[#C9A84C] px-6 py-2.5 text-sm font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? "Salvando..." : "Salvar Template"}
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
        <div className="space-y-6">
          {/* Logo */}
          <fieldset className="space-y-4 rounded-2xl border border-white/5 bg-white/[0.02] p-5">
            <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
              <ImageIcon className="h-4 w-4 text-[#C9A84C]" />
              Logotipo
            </legend>
            <div className="relative h-32 w-32 overflow-hidden rounded-xl border-2 border-dashed border-white/10 bg-white/[0.02]">
              {template.logo_url ? (
                <img src={template.logo_url} alt="Logo" className="h-full w-full object-contain p-2" />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center text-white/30">
                  <ImageIcon className="h-8 w-8" />
                  <p className="mt-2 text-xs">Sem logotipo</p>
                </div>
              )}
              <input
                type="file"
                accept="image/*"
                onChange={handleLogoUpload}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </div>
            <p className="text-xs text-white/40">PNG/JPG até 2MB. Recomendado: fundo transparente.</p>
          </fieldset>

          {/* Empresa */}
          <fieldset className="space-y-4 rounded-2xl border border-white/5 bg-white/[0.02] p-5">
            <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
              <FileText className="h-4 w-4 text-[#C9A84C]" />
              Dados da Empresa
            </legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-white/50">Nome da Empresa</label>
                <input
                  value={template.company_name ?? ""}
                  onChange={(e) => handleChange("company_name", e.target.value)}
                  placeholder="Nome fantasia"
                  className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">CNPJ</label>
                <input
                  value={template.company_cnpj ?? ""}
                  onChange={(e) => handleChange("company_cnpj", e.target.value.replace(/\D/g, "").slice(0, 14))}
                  placeholder="00000000000000"
                  className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Telefone</label>
                <input
                  value={template.company_phone ?? ""}
                  onChange={(e) => handleChange("company_phone", e.target.value)}
                  placeholder="(99) 99999-9999"
                  className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">E-mail</label>
                <input
                  type="email"
                  value={template.company_email ?? ""}
                  onChange={(e) => handleChange("company_email", e.target.value)}
                  placeholder="contato@empresa.com"
                  className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Endereço</label>
              <input
                value={template.company_address ?? ""}
                onChange={(e) => handleChange("company_address", e.target.value)}
                placeholder="Rua, número, bairro, cidade/UF"
                className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
              />
            </div>
          </fieldset>

          {/* Textos */}
          <fieldset className="space-y-4 rounded-2xl border border-white/5 bg-white/[0.02] p-5">
            <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
              <FileText className="h-4 w-4 text-[#C9A84C]" />
              Textos do Documento
            </legend>
            <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
              <div>
                <label className="mb-1 block text-xs text-white/50">Título</label>
                <input
                  value={template.warranty_title ?? ""}
                  onChange={(e) => handleChange("warranty_title", e.target.value)}
                  placeholder="TERMO DE GARANTIA"
                  className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-white/50">Dias de Garantia</label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={template.validity_days}
                  onChange={(e) => handleChange("validity_days", Number(e.target.value))}
                  className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none focus:border-[#C9A84C]/50"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Introdução</label>
              <textarea
                value={template.warranty_intro ?? ""}
                onChange={(e) => handleChange("warranty_intro", e.target.value)}
                rows={2}
                className="w-full resize-none rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Termos e Condições</label>
              <textarea
                value={template.warranty_terms ?? ""}
                onChange={(e) => handleChange("warranty_terms", e.target.value)}
                rows={5}
                className="w-full resize-none rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Exclusões</label>
              <textarea
                value={template.warranty_exclusions ?? ""}
                onChange={(e) => handleChange("warranty_exclusions", e.target.value)}
                rows={3}
                className="w-full resize-none rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-white/50">Rodapé</label>
              <input
                value={template.footer_text ?? ""}
                onChange={(e) => handleChange("footer_text", e.target.value)}
                placeholder="AR Consertos - Qualidade e Confiança"
                className="w-full rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-[#C9A84C]/50"
              />
            </div>
          </fieldset>

          {/* Cores */}
          <fieldset className="space-y-4 rounded-2xl border border-white/5 bg-white/[0.02] p-5">
            <legend className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-white">
              <FileText className="h-4 w-4 text-[#C9A84C]" />
              Cores do Documento
            </legend>
            <div className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  { key: "primary_color", label: "Cor Primária", fallback: "#C9A84C" },
                  { key: "secondary_color", label: "Cor Secundária", fallback: "#E30613" },
                ] as const
              ).map((c) => (
                <div key={c.key}>
                  <label className="mb-1 block text-xs text-white/50">{c.label}</label>
                  <div className="flex items-center gap-3">
                    <input
                      type="color"
                      value={template[c.key] ?? c.fallback}
                      onChange={(e) => handleChange(c.key, e.target.value)}
                      className="h-10 w-16 cursor-pointer rounded-lg border border-white/10 bg-white/[0.03]"
                    />
                    <input
                      type="text"
                      value={template[c.key] ?? c.fallback}
                      onChange={(e) => handleChange(c.key, e.target.value)}
                      className="flex-1 rounded-xl border border-white/5 bg-white/[0.03] px-4 py-2.5 text-sm text-white outline-none focus:border-[#C9A84C]/50"
                    />
                  </div>
                </div>
              ))}
            </div>
          </fieldset>
        </div>

        {showPreview && (
          <div className="lg:col-span-1">
            <div className="sticky top-6 overflow-hidden rounded-2xl border border-white/5 bg-white/[0.02]">
              <div className="flex items-center justify-between border-b border-white/5 p-4">
                <h3 className="flex items-center gap-2 font-bebas text-lg tracking-wide text-white">
                  <FileText className="h-5 w-5 text-[#C9A84C]" />
                  Preview do PDF
                </h3>
                <button
                  onClick={() => setShowPreview(false)}
                  className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
              </div>
              <div className="max-h-[70vh] overflow-y-auto p-6">
                <div className="mx-auto max-w-xl rounded-xl bg-white shadow-2xl">
                  <div className="border-b border-gray-200 p-6">
                    <div className="flex items-center gap-3">
                      {template.logo_url ? (
                        <img src={template.logo_url} alt="Logo" className="h-16 w-16 object-contain" />
                      ) : (
                        <div className="flex h-16 w-16 items-center justify-center rounded-lg bg-gray-100 text-xs text-gray-400">
                          Logo
                        </div>
                      )}
                      <div>
                        <h1 className="text-xl font-bold text-gray-900">
                          {template.company_name || "EMPRESA"}
                        </h1>
                        <p className="text-xs text-gray-600">
                          {template.company_cnpj
                            ? "CNPJ: " +
                              template.company_cnpj.replace(
                                /(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/,
                                "$1.$2.$3/$4-$5"
                              )
                            : ""}
                        </p>
                        <p className="text-xs text-gray-600">{template.company_phone}</p>
                      </div>
                    </div>
                  </div>

                  <div className="p-6">
                    <h2
                      className="mb-6 text-center text-xl font-bold"
                      style={{ color: template.primary_color ?? "#C9A84C" }}
                    >
                      {template.warranty_title || "TERMO DE GARANTIA"}
                    </h2>

                    {template.warranty_intro && (
                      <p className="mb-4 text-xs text-gray-600">{template.warranty_intro}</p>
                    )}

                    <div className="mb-4 rounded-lg bg-gray-50 p-4">
                      <p className="mb-2 text-xs font-semibold text-gray-900">TERMOS DA GARANTIA</p>
                      <p className="whitespace-pre-wrap text-xs text-gray-600">
                        {template.warranty_terms}
                      </p>
                    </div>

                    {template.warranty_exclusions && (
                      <div className="mb-4">
                        <p className="text-xs font-semibold text-gray-900">EXCLUSÕES</p>
                        <p className="whitespace-pre-wrap text-xs text-gray-600">
                          {template.warranty_exclusions}
                        </p>
                      </div>
                    )}

                    <p
                      className="mt-6 text-sm font-semibold"
                      style={{ color: template.primary_color ?? "#C9A84C" }}
                    >
                      Válido por {template.validity_days} dias após a conclusão do serviço
                    </p>

                    <div className="mt-8 grid grid-cols-2 gap-8">
                      <div className="border-t border-gray-300 pt-2 text-center text-[10px] text-gray-600">
                        Assinatura do Técnico
                      </div>
                      <div className="border-t border-gray-300 pt-2 text-center text-[10px] text-gray-600">
                        Assinatura do Cliente
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-gray-200 bg-gray-50 px-6 py-4">
                    <p className="text-center text-[10px] text-gray-500">{template.footer_text}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
