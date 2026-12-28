"use client";

import { compressImageToWebP, createPreviewUrl, deleteFromStorage, extractStoragePath } from "@/lib/imageUtils";
import { supabase } from "@/lib/supabase";
import {
  Calendar,
  Check,
  Cpu,
  Eye,
  Flame,
  Image,
  Info,
  Megaphone,
  Palette,
  Plus,
  RotateCcw,
  Save,
  ShoppingBag,
  Sparkles,
  Tag,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

type ThemeType = "default" | "black_friday" | "christmas" | "custom";

interface ThemeSettingsState {
  active_theme: ThemeType;
  banner_enabled: boolean;
  banner_text: string;
  banner_bg_color: string;
  discount_badge_text: string;
  holiday_notice: string;
  /* Personalização de marca livre */
  primary_color: string;
  accent_color: string;
  logo_url: string;
  banner_image_url: string;
  /* Cores completas do site */
  background_color: string;
  header_background: string;
  header_text: string;
  footer_background: string;
  footer_text: string;
  card_background: string;
  card_text: string;
  card_border: string;
  button_background: string;
  button_text: string;
  text_primary: string;
  text_muted: string;
  icon_color: string;
  services_color: string;
  inverter_color: string;
}

const PRESET_COLORS = [
  { name: "Roxo Black Friday", hex: "#9333ea" },
  { name: "Amarelo Ouro", hex: "#eab308" },
  { name: "Vermelho Natal", hex: "#991b1b" },
  { name: "Verde Pinheiro", hex: "#166534" },
  { name: "Dourado Festas", hex: "#d97706" },
  { name: "Azul Tecnológico", hex: "#2563eb" },
];

export default function TemaAdminPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /* Previews locais de imagem (antes de salvar) */
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [bannerImagePreview, setBannerImagePreview] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingBannerImage, setUploadingBannerImage] = useState(false);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [state, setState] = useState<ThemeSettingsState>({
    active_theme: "default",
    banner_enabled: false,
    banner_text: "",
    banner_bg_color: "#9333ea",
    discount_badge_text: "",
    holiday_notice: "",
    primary_color: "#C9A84C",
    accent_color: "#E30613",
    logo_url: "",
    banner_image_url: "",
    background_color: "#0a0a0a",
    header_background: "#111111",
    header_text: "#ffffff",
    footer_background: "#111111",
    footer_text: "#ffffff",
    card_background: "#161616",
    card_text: "#ffffff",
    card_border: "#2a2a2a",
    button_background: "#E30613",
    button_text: "#ffffff",
    text_primary: "#ffffff",
    text_muted: "#999999",
    icon_color: "#E30613",
    services_color: "#E30613",
    inverter_color: "#8B5CF6",
  });

  useEffect(() => {
    async function loadSettings() {
      try {
        const { data, error } = await supabase
          .from("site_settings")
          .select("*")
          .eq("id", 1)
          .maybeSingle();

        if (!error && data) {
          setState({
            active_theme: data.active_theme || "default",
            banner_enabled: Boolean(data.banner_enabled),
            banner_text: data.banner_text || "",
            banner_bg_color: data.banner_bg_color || "#9333ea",
            discount_badge_text: data.discount_badge_text || "",
            holiday_notice: data.holiday_notice || "",
            primary_color: data.primary_color || "#C9A84C",
            accent_color: data.accent_color || "#E30613",
            logo_url: data.logo_url || "",
            banner_image_url: data.banner_image_url || "",
            background_color: data.background_color || "#0a0a0a",
            header_background: data.header_background || "#111111",
            header_text: data.header_text || "#ffffff",
            footer_background: data.footer_background || "#111111",
            footer_text: data.footer_text || "#ffffff",
            card_background: data.card_background || "#161616",
            card_text: data.card_text || "#ffffff",
            card_border: data.card_border || "#2a2a2a",
            button_background: data.button_background || "#E30613",
            button_text: data.button_text || "#ffffff",
            text_primary: data.text_primary || "#ffffff",
            text_muted: data.text_muted || "#999999",
            icon_color: data.icon_color || "#E30613",
            services_color: data.services_color || "#E30613",
            inverter_color: data.inverter_color || "#8B5CF6",
          });
          // Pré-carrega previews das imagens já salvas
          if (data.logo_url) setLogoPreview(data.logo_url);
          if (data.banner_image_url) setBannerImagePreview(data.banner_image_url);
        }
      } catch (err) {
        console.error("Erro ao carregar configurações de tema:", err);
        toast.error("Erro ao carregar configurações.");
      } finally {
        setLoading(false);
      }
    }

    loadSettings();
  }, []);

  const handleApplyPreset = (theme: ThemeType) => {
    if (theme === "black_friday") {
      setState((prev) => ({
        ...prev,
        active_theme: "black_friday",
        banner_enabled: true,
        banner_text: "🔥 BLACK FRIDAY: Super Revisão de Fim de Ano com Desconto Especial!",
        banner_bg_color: "#9333ea",
        discount_badge_text: "20% OFF BLACK FRIDAY",
        primary_color: "#a855f7",
        accent_color: "#9333ea",
        background_color: "#0a0a12",
        header_background: "#12121a",
        header_text: "#ffffff",
        footer_background: "#0a0a12",
        footer_text: "#ffffff",
        card_background: "#16161f",
        card_text: "#ffffff",
        card_border: "#2a2a3a",
        button_background: "#9333ea",
        button_text: "#ffffff",
        text_primary: "#ffffff",
        text_muted: "#a0a0b0",
        icon_color: "#a855f7",
        services_color: "#a855f7",
        inverter_color: "#9333ea",
      }));
      toast.info("Tema Black Friday aplicado!");
    } else if (theme === "christmas") {
      setState((prev) => ({
        ...prev,
        active_theme: "christmas",
        banner_enabled: false,
        banner_text: "",
        banner_bg_color: "#991b1b",
        discount_badge_text: "",
        holiday_notice: "",
        primary_color: "#d4af37",
        accent_color: "#991b1b",
        background_color: "#0d0d0d",
        header_background: "#1a0f0f",
        header_text: "#ffffff",
        footer_background: "#0d0d0d",
        footer_text: "#ffffff",
        card_background: "#1a1212",
        card_text: "#ffffff",
        card_border: "#3a2020",
        button_background: "#991b1b",
        button_text: "#ffffff",
        text_primary: "#ffffff",
        text_muted: "#b0a0a0",
        icon_color: "#d4af37",
        services_color: "#991b1b",
        inverter_color: "#d4af37",
      }));
      toast.info("Tema Natal aplicado!");
    } else if (theme === "custom") {
      setState((prev) => ({
        ...prev,
        active_theme: "custom",
      }));
      toast.info("Modo Personalizado ativo! Ajuste as cores como quiser.");
    } else {
      setState((prev) => ({
        ...prev,
        active_theme: "default",
        banner_enabled: false,
        banner_text: "",
        banner_bg_color: "#9333ea",
        discount_badge_text: "",
        holiday_notice: "",
        primary_color: "#C9A84C",
        accent_color: "#E30613",
        background_color: "#0a0a0a",
        header_background: "#111111",
        header_text: "#ffffff",
        footer_background: "#111111",
        footer_text: "#ffffff",
        card_background: "#161616",
        card_text: "#ffffff",
        card_border: "#2a2a2a",
        button_background: "#E30613",
        button_text: "#ffffff",
        text_primary: "#ffffff",
        text_muted: "#999999",
        icon_color: "#E30613",
        services_color: "#E30613",
        inverter_color: "#8B5CF6",
      }));
      toast.info("Tema padrão restaurado!");
    }
  };

  /* ===== Upload de imagens de marca (logo e banner) ===== */
  const BUCKET = "banners";
  const FOLDER = "site-assets";

  const removeStoredImage = async (url: string | null) => {
    if (!url) return;
    const path = extractStoragePath(url, BUCKET);
    if (path) await deleteFromStorage(supabase, BUCKET, url);
  };

  const uploadThemeImage = async (
    file: File,
    kind: "logo" | "banner",
    oldUrl: string | null
  ): Promise<string> => {
    if (oldUrl) await removeStoredImage(oldUrl);

    const webpFile = await compressImageToWebP(
      file,
      kind === "logo" ? 120 : 260,
      kind === "logo" ? 512 : 1600,
      kind === "logo" ? 512 : 600
    );

    const filePath = `${FOLDER}/${kind}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}.webp`;

    const { error } = await supabase.storage.from(BUCKET).upload(filePath, webpFile);
    if (error) throw error;

    const { data } = supabase.storage.from(BUCKET).getPublicUrl(filePath);
    return data.publicUrl;
  };

  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      setLogoPreview(createPreviewUrl(file));
      const url = await uploadThemeImage(file, "logo", state.logo_url);
      setState({ ...state, logo_url: url });
      toast.success("Logo da marca atualizada!");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erro ao enviar logo";
      toast.error(msg);
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleBannerImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBannerImage(true);
    try {
      setBannerImagePreview(createPreviewUrl(file));
      const url = await uploadThemeImage(file, "banner", state.banner_image_url);
      setState({ ...state, banner_image_url: url });
      toast.success("Imagem de banner atualizada!");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erro ao enviar banner";
      toast.error(msg);
    } finally {
      setUploadingBannerImage(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Erro ao salvar tema.");
      }

      toast.success("Configurações de tema e banners salvas com sucesso!");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Erro desconhecido";
      toast.error(`Falha ao salvar: ${msg}`);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <div className="flex items-center gap-2 text-primary font-medium text-sm mb-1">
            <Palette className="w-4 h-4" />
            <span>Módulo Visual do Site</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Temas Sazonais & Banners
          </h1>
          <p className="text-sm text-white/60 mt-1">
            Personalize a aparência do site público para campanhas comerciais (Black Friday, Natal) sem alterar código.
          </p>
        </div>

        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-primary text-black font-semibold hover:bg-primary/90 transition-colors disabled:opacity-50 shadow-lg shadow-primary/20"
        >
          {saving ? (
            <div className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
          ) : (
            <Save className="w-4 h-4" />
          )}
          <span>{saving ? "Salvando..." : "Salvar Alterações"}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Formulário Principal */}
        <div className="space-y-6">
          {/* Card Seletor de Tema */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 sm:p-6 space-y-4">
            <label className="block text-sm font-semibold text-white">
              1. Selecione o Tema Ativo
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* Tema Padrão */}
              <button
                type="button"
                onClick={() => handleApplyPreset("default")}
                className={`relative p-4 rounded-xl border text-left transition-all ${
                  state.active_theme === "default"
                    ? "border-primary bg-primary/10 ring-1 ring-primary"
                    : "border-white/10 bg-white/[0.02] hover:border-white/20"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-white">Padrão</span>
                  {state.active_theme === "default" && (
                    <Check className="w-4 h-4 text-primary" />
                  )}
                </div>
                <p className="text-xs text-white/50">
                  Visual técnico tradicional da AR Consertos (Cinza & Dourado).
                </p>
              </button>

              {/* Tema Black Friday */}
              <button
                type="button"
                onClick={() => handleApplyPreset("black_friday")}
                className={`relative p-4 rounded-xl border text-left transition-all ${
                  state.active_theme === "black_friday"
                    ? "border-purple-500 bg-purple-500/15 ring-1 ring-purple-500"
                    : "border-white/10 bg-white/[0.02] hover:border-white/20"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-purple-300 flex items-center gap-1.5">
                    <Flame className="w-4 h-4 text-purple-400" />
                    Black Friday
                  </span>
                  {state.active_theme === "black_friday" && (
                    <Check className="w-4 h-4 text-purple-400" />
                  )}
                </div>
                <p className="text-xs text-white/50">
                  Fundo escuro profundo, detalhes neônio em roxo e apelo de urgência.
                </p>
              </button>

              {/* Tema Natal */}
              <button
                type="button"
                onClick={() => handleApplyPreset("christmas")}
                className={`relative p-4 rounded-xl border text-left transition-all ${
                  state.active_theme === "christmas"
                    ? "border-red-600 bg-red-600/15 ring-1 ring-red-500"
                    : "border-white/10 bg-white/[0.02] hover:border-white/20"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-red-300 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-red-400" />
                    Natal
                  </span>
                  {state.active_theme === "christmas" && (
                    <Check className="w-4 h-4 text-red-400" />
                  )}
                </div>
                <p className="text-xs text-white/50">
                  Toques festivos em vermelho escuro, verde pinheiro e votos de fim de ano.
                </p>
              </button>

              {/* Tema Personalizado (cores + imagens livres) */}
              <button
                type="button"
                onClick={() => handleApplyPreset("custom")}
                className={`relative p-4 rounded-xl border text-left transition-all ${
                  state.active_theme === "custom"
                    ? "border-primary bg-primary/15 ring-1 ring-primary"
                    : "border-white/10 bg-white/[0.02] hover:border-white/20"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-primary flex items-center gap-1.5">
                    <Palette className="w-4 h-4 text-primary" />
                    Personalizado
                  </span>
                  {state.active_theme === "custom" && (
                    <Check className="w-4 h-4 text-primary" />
                  )}
                </div>
                <p className="text-xs text-white/50">
                  Cores da marca e imagens (logo/banner) definidas por você.
                </p>
              </button>
            </div>

            {/* Ações rápidas de preenchimento de sugestões */}
            <div className="pt-2 flex flex-wrap items-center gap-2">
              <span className="text-xs text-white/50">Preenchimento rápido:</span>
              <button
                type="button"
                onClick={() => handleApplyPreset("black_friday")}
                className="px-2.5 py-1 text-xs rounded-lg bg-purple-950/60 border border-purple-800 text-purple-300 hover:bg-purple-900/60 transition-colors"
              >
                Aplicar sugestões Black Friday
              </button>
              <button
                type="button"
                onClick={() => handleApplyPreset("christmas")}
                className="px-2.5 py-1 text-xs rounded-lg bg-red-950/60 border border-red-800 text-red-300 hover:bg-red-900/60 transition-colors"
              >
                Aplicar sugestões Natal
              </button>
              <button
                type="button"
                onClick={() => handleApplyPreset("default")}
                className="px-2.5 py-1 text-xs rounded-lg bg-white/5 border border-white/10 text-white/70 hover:bg-white/10 transition-colors"
              >
                <RotateCcw className="w-3 h-3 inline mr-1" />
                Limpar
              </button>
            </div>
          </div>

          {/* Card Banner do Topo */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <label className="text-sm font-semibold text-white flex items-center gap-2">
                  <Megaphone className="w-4 h-4 text-primary" />
                  2. Banner Promocional do Topo
                </label>
                <p className="text-xs text-white/50 mt-0.5">
                  Faixa chamativa exibida no topo do site para todos os visitantes.
                </p>
              </div>

              {/* Switch de Ativação */}
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={state.banner_enabled}
                  onChange={(e) => setState({ ...state, banner_enabled: e.target.checked })}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-white/10 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
              </label>
            </div>

            {/* Campos do Banner */}
            <div className={`space-y-4 pt-2 transition-opacity ${state.banner_enabled ? "opacity-100" : "opacity-40"}`}>
              <div>
                <label className="block text-xs font-medium text-white/70 mb-1.5">
                  Texto do Banner
                </label>
                <input
                  type="text"
                  value={state.banner_text}
                  onChange={(e) => setState({ ...state, banner_text: e.target.value })}
                  placeholder="Ex: 🔥 Super Revisão de Fim de Ano com Desconto Especial!"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-sm placeholder:text-white/30 focus:outline-none focus:border-primary transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-white/70 mb-1.5">
                  Cor de Fundo do Banner
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 border border-white/10 rounded-xl px-3 py-1.5 bg-black/40">
                    <input
                      type="color"
                      value={state.banner_bg_color}
                      onChange={(e) => setState({ ...state, banner_bg_color: e.target.value })}
                      className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                    />
                    <input
                      type="text"
                      value={state.banner_bg_color}
                      onChange={(e) => setState({ ...state, banner_bg_color: e.target.value })}
                      className="w-24 bg-transparent text-sm font-mono text-white focus:outline-none"
                    />
                  </div>

                  {/* Preset chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {PRESET_COLORS.map((preset) => (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => setState({ ...state, banner_bg_color: preset.hex })}
                        title={preset.name}
                        className="px-2.5 py-1 text-xs rounded-lg border border-white/10 flex items-center gap-1.5 hover:scale-105 transition-all text-white/80"
                        style={{ backgroundColor: `${preset.hex}22` }}
                      >
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: preset.hex }} />
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Card Selo de Desconto & Aviso de Expediente */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 sm:p-6 space-y-5">
            <div>
              <label className="text-sm font-semibold text-white flex items-center gap-2">
                <Tag className="w-4 h-4 text-primary" />
                3. Selo de Desconto nos Serviços
              </label>
              <p className="text-xs text-white/50 mt-0.5">
                Texto em destaque exibido nos cards de serviço (ex: &quot;20% OFF&quot;, &quot;Diagnóstico Grátis&quot;). Se vazio, não aparece.
              </p>
              <div className="mt-2.5">
                <input
                  type="text"
                  value={state.discount_badge_text}
                  onChange={(e) => setState({ ...state, discount_badge_text: e.target.value })}
                  placeholder="Ex: 20% OFF BLACK FRIDAY"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-sm placeholder:text-white/30 focus:outline-none focus:border-primary transition-colors"
                />
              </div>
            </div>

            <div className="border-t border-white/10 pt-5">
              <label className="text-sm font-semibold text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-primary" />
                4. Aviso de Expediente / Recesso
              </label>
              <p className="text-xs text-white/50 mt-0.5">
                Faixa informativa para comunicar horários especiais de feriados, recesso de final de ano ou plantão.
              </p>
              <div className="mt-2.5">
                <textarea
                  rows={2}
                  value={state.holiday_notice}
                  onChange={(e) => setState({ ...state, holiday_notice: e.target.value })}
                  placeholder="Ex: Recesso de fim de ano de 24/12 a 02/01. Atendimento de emergência pelo WhatsApp (79) 99944-6596."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-sm placeholder:text-white/30 focus:outline-none focus:border-primary transition-colors resize-none"
                />
              </div>
            </div>
          </div>

          {/* Card Cores da Marca */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 sm:p-6 space-y-5">
            <div>
              <label className="text-sm font-semibold text-white flex items-center gap-2">
                <Palette className="w-4 h-4 text-primary" />
                5. Cores da Marca (Personalizado)
              </label>
              <p className="text-xs text-white/50 mt-0.5">
                Cores aplicadas ao logo, botões, destaques e selos quando o tema &quot;Personalizado&quot; está ativo.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 items-end">
              <div>
                <label className="block text-xs font-medium text-white/70 mb-1.5">
                  Cor Primária (destaques / logo)
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="color"
                    value={state.primary_color}
                    onChange={(e) => setState({ ...state, primary_color: e.target.value })}
                    className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent"
                  />
                  <input
                    type="text"
                    value={state.primary_color}
                    onChange={(e) => setState({ ...state, primary_color: e.target.value })}
                    className="w-24 bg-transparent text-sm font-mono text-white focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-white/70 mb-1.5">
                  Cor de Acento (botões / CTAs)
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="color"
                    value={state.accent_color}
                    onChange={(e) => setState({ ...state, accent_color: e.target.value })}
                    className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent"
                  />
                  <input
                    type="text"
                    value={state.accent_color}
                    onChange={(e) => setState({ ...state, accent_color: e.target.value })}
                    className="w-24 bg-transparent text-sm font-mono text-white focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 pt-1">
              <span className="text-xs text-white/50">Aplicar rápido:</span>
              {PRESET_COLORS.map((preset) => (
                <button
                  key={preset.hex}
                  type="button"
                  onClick={() =>
                    setState({
                      ...state,
                      primary_color: preset.hex,
                      accent_color:
                        preset.hex === "#9333ea" ? "#eab308" : preset.hex,
                    })
                  }
                  title={preset.name}
                  className="px-2.5 py-1 text-xs rounded-lg border border-white/10 flex items-center gap-1.5 hover:scale-105 transition-all text-white/80"
                  style={{ backgroundColor: `${preset.hex}22` }}
                >
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: preset.hex }} />
                  {preset.name}
                </button>
              ))}
            </div>
          </div>

          {/* Card Cores Completas do Site */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 sm:p-6 space-y-5">
            <div>
              <label className="text-sm font-semibold text-white flex items-center gap-2">
                <Palette className="w-4 h-4 text-primary" />
                6. Cores Completas do Site
              </label>
              <p className="text-xs text-white/50 mt-0.5">
                Controle total de todas as cores do site público: fundo, cabeçalho, rodapé, cards, botões e texto.
              </p>
            </div>

            {/* Fundo do Site */}
            <div className="border-t border-white/10 pt-4">
              <label className="block text-xs font-medium text-white/70 mb-2">Fundo do Site</label>
              <div className="flex items-center gap-3">
                <input type="color" value={state.background_color} onChange={(e) => setState({ ...state, background_color: e.target.value })} className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent" />
                <input type="text" value={state.background_color} onChange={(e) => setState({ ...state, background_color: e.target.value })} className="w-24 bg-transparent text-sm font-mono text-white focus:outline-none" />
              </div>
            </div>

            {/* Header */}
            <div className="border-t border-white/10 pt-4">
              <label className="block text-xs font-medium text-white/70 mb-2">Cabeçalho (Header)</label>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Cor de Fundo</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.header_background} onChange={(e) => setState({ ...state, header_background: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.header_background} onChange={(e) => setState({ ...state, header_background: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Cor do Texto</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.header_text} onChange={(e) => setState({ ...state, header_text: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.header_text} onChange={(e) => setState({ ...state, header_text: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="border-t border-white/10 pt-4">
              <label className="block text-xs font-medium text-white/70 mb-2">Rodapé (Footer)</label>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Cor de Fundo</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.footer_background} onChange={(e) => setState({ ...state, footer_background: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.footer_background} onChange={(e) => setState({ ...state, footer_background: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Cor do Texto</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.footer_text} onChange={(e) => setState({ ...state, footer_text: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.footer_text} onChange={(e) => setState({ ...state, footer_text: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
              </div>
            </div>

            {/* Cards */}
            <div className="border-t border-white/10 pt-4">
              <label className="block text-xs font-medium text-white/70 mb-2">Cards</label>
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Fundo</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.card_background} onChange={(e) => setState({ ...state, card_background: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.card_background} onChange={(e) => setState({ ...state, card_background: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Texto</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.card_text} onChange={(e) => setState({ ...state, card_text: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.card_text} onChange={(e) => setState({ ...state, card_text: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Borda</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.card_border} onChange={(e) => setState({ ...state, card_border: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.card_border} onChange={(e) => setState({ ...state, card_border: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
              </div>
            </div>

            {/* Botões */}
            <div className="border-t border-white/10 pt-4">
              <label className="block text-xs font-medium text-white/70 mb-2">Botões</label>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Fundo</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.button_background} onChange={(e) => setState({ ...state, button_background: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.button_background} onChange={(e) => setState({ ...state, button_background: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Texto</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.button_text} onChange={(e) => setState({ ...state, button_text: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.button_text} onChange={(e) => setState({ ...state, button_text: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
              </div>
            </div>

            {/* Texto Geral */}
            <div className="border-t border-white/10 pt-4">
              <label className="block text-xs font-medium text-white/70 mb-2">Texto Geral</label>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Texto Principal</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.text_primary} onChange={(e) => setState({ ...state, text_primary: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.text_primary} onChange={(e) => setState({ ...state, text_primary: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Texto Secundário (suave)</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.text_muted} onChange={(e) => setState({ ...state, text_muted: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.text_muted} onChange={(e) => setState({ ...state, text_muted: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
              </div>
            </div>

            {/* Cor dos Ícones */}
            <div className="pt-4 border-t border-white/5">
              <label className="block text-xs font-medium text-white/70 mb-2">Ícones e Seções</label>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Cor dos Ícones</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.icon_color} onChange={(e) => setState({ ...state, icon_color: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.icon_color} onChange={(e) => setState({ ...state, icon_color: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Seção Serviços (linha/glow)</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.services_color} onChange={(e) => setState({ ...state, services_color: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.services_color} onChange={(e) => setState({ ...state, services_color: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-white/40 mb-1 block">Seção Tecnologia Avançada (linha/glow)</span>
                  <div className="flex items-center gap-2">
                    <input type="color" value={state.inverter_color} onChange={(e) => setState({ ...state, inverter_color: e.target.value })} className="w-8 h-8 rounded cursor-pointer border-0 bg-transparent" />
                    <input type="text" value={state.inverter_color} onChange={(e) => setState({ ...state, inverter_color: e.target.value })} className="w-20 bg-transparent text-xs font-mono text-white focus:outline-none" />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Card Imagens da Marca */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 sm:p-6 space-y-5">
            <div>
              <label className="text-sm font-semibold text-white flex items-center gap-2">
                <Image className="w-4 h-4 text-primary" />
                7. Imagens da Marca (Logo e Banner)
              </label>
              <p className="text-xs text-white/50 mt-0.5">
                Substitua a logo padrão e defina uma imagem de fundo/banner para o tema. Enviadas para o Supabase Storage.
              </p>
            </div>

            {/* Logo */}
            <div className="space-y-3">
              <label className="block text-xs font-medium text-white/70 mb-1.5">
                Logo da Marca
              </label>
              <div className="flex items-center gap-4">
                <div className="relative group">
                  {logoPreview || state.logo_url ? (
                    <img
                      src={logoPreview || state.logo_url}
                      alt="Logo preview"
                      className="w-16 h-16 rounded-xl object-cover border border-white/10 bg-black/40"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl border-2 border-dashed border-white/20 bg-black/40 flex items-center justify-center">
                      <Image className="w-7 h-7 text-white/40" />
                    </div>
                  )}
                  <input
                    id="logo-input"
                    type="file"
                    accept="image/*"
                    onChange={handleLogoChange}
                    disabled={uploadingLogo}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    onClick={() => document.getElementById("logo-input")?.click()}
                    disabled={uploadingLogo}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border transition-colors ${
                      uploadingLogo
                        ? "border-white/20 bg-white/10 text-white/50 cursor-not-allowed"
                        : "border-primary/50 hover:border-primary text-primary hover:bg-primary/10 cursor-pointer"
                    }`}
                  >
                    {uploadingLogo ? (
                      <div className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    <span className="text-xs font-medium">{uploadingLogo ? "Enviando..." : "Escolher logo"}</span>
                  </button>
                  {state.logo_url && (
                    <button
                      type="button"
                      onClick={() => {
                        removeStoredImage(state.logo_url);
                        setState({ ...state, logo_url: "" });
                        setLogoPreview(null);
                        toast.success("Logo removida.");
                      }}
                      className="absolute -right-1 -top-1 p-1 bg-red-500/90 hover:bg-red-600 rounded-full text-white text-[10px]"
                      aria-label="Remover logo"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <div className="text-xs text-white/60 leading-relaxed">
                  PNG ou WebP, até 512×512 px. Fundo transparente recomendado.
                </div>
              </div>
            </div>

            {/* Imagem de banner */}
            <div className="space-y-3 border-t border-white/10 pt-5">
              <label className="block text-xs font-medium text-white/70 mb-1.5">
                Imagem de Banner / Fundo do Tema
              </label>
              <div className="flex items-center gap-4">
                <div className="relative group">
                  {bannerImagePreview || state.banner_image_url ? (
                    <img
                      src={bannerImagePreview || state.banner_image_url}
                      alt="Banner preview"
                      className="w-48 h-20 rounded-xl object-cover border border-white/10 bg-black/40"
                    />
                  ) : (
                    <div className="w-48 h-20 rounded-xl border-2 border-dashed border-white/20 bg-black/40 flex items-center justify-center">
                      <Image className="w-8 h-8 text-white/40" />
                    </div>
                  )}
                  <input
                    id="banner-input"
                    type="file"
                    accept="image/*"
                    onChange={handleBannerImageChange}
                    disabled={uploadingBannerImage}
                    className="sr-only"
                  />
                  <button
                    type="button"
                    onClick={() => document.getElementById("banner-input")?.click()}
                    disabled={uploadingBannerImage}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border transition-colors ${
                      uploadingBannerImage
                        ? "border-white/20 bg-white/10 text-white/50 cursor-not-allowed"
                        : "border-primary/50 hover:border-primary text-primary hover:bg-primary/10 cursor-pointer"
                    }`}
                  >
                    {uploadingBannerImage ? (
                      <div className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    <span className="text-xs font-medium">{uploadingBannerImage ? "Enviando..." : "Escolher banner"}</span>
                  </button>
                  {state.banner_image_url && (
                    <button
                      type="button"
                      onClick={() => {
                        removeStoredImage(state.banner_image_url);
                        setState({ ...state, banner_image_url: "" });
                        setBannerImagePreview(null);
                        toast.success("Banner removido.");
                      }}
                      className="absolute -right-1 -top-1 p-1 bg-red-500/90 hover:bg-red-600 rounded-full text-white text-[10px]"
                      aria-label="Remover banner"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <div className="text-xs text-white/60 leading-relaxed">
                  PNG ou WebP, recomendado até 1600×600 px.
                </div>
              </div>
            </div>
          </div>

        </div>

        {/* Coluna da Direita: Live Preview */}
        <div className="space-y-6">
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2 text-white font-semibold text-sm">
                <Eye className="w-4 h-4 text-primary" />
                <span>Pré-visualização ao Vivo</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-white/10 text-white/70">
                  {state.active_theme}
                </span>
                <div className="flex items-center gap-1 ml-2 border border-white/10 rounded-lg overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setPreviewZoom((z) => Math.max(0.4, z - 0.1))}
                    className="px-2 py-1 text-white/70 hover:bg-white/10 transition-colors text-xs font-bold"
                    title="Diminuir"
                  >
                    −
                  </button>
                  <span className="px-1.5 text-[10px] font-mono text-white/50 min-w-[36px] text-center">
                    {Math.round(previewZoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewZoom((z) => Math.min(2, z + 0.1))}
                    className="px-2 py-1 text-white/70 hover:bg-white/10 transition-colors text-xs font-bold"
                    title="Aumentar"
                  >
                    +
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewZoom(1)}
                    className="px-2 py-1 text-white/50 hover:bg-white/10 transition-colors text-[10px] border-l border-white/10"
                    title="Resetar"
                  >
                    100%
                  </button>
                </div>
              </div>
            </div>

            {/* Réplica completa do site */}
            <div
              className="rounded-xl border border-white/10 shadow-2xl overflow-auto"
              style={{ maxHeight: "70vh" }}
            >
            <div
              style={{
                backgroundColor: state.background_color,
                color: state.text_primary,
                transform: `scale(${previewZoom})`,
                transformOrigin: "top center",
              }}
            >
              {/* Banner Promocional */}
              {state.banner_enabled && state.banner_text ? (
                <div
                  className="py-2.5 px-4 text-center font-bold text-sm"
                  style={{ backgroundColor: state.banner_bg_color, color: getContrastColor(state.banner_bg_color) }}
                >
                  {state.banner_text}
                </div>
              ) : null}

              {/* Aviso de Expediente */}
              {state.holiday_notice ? (
                <div
                  className="py-2 px-4 text-center text-xs font-medium flex items-center justify-center gap-2"
                  style={{
                    backgroundColor: `${state.accent_color}15`,
                    color: state.accent_color,
                    borderBottom: `1px solid ${state.accent_color}40`,
                  }}
                >
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  {state.holiday_notice}
                </div>
              ) : null}

              {/* Header */}
              <div
                className="px-4 py-3 flex items-center justify-between border-b"
                style={{
                  backgroundColor: state.header_background,
                  color: state.header_text,
                  borderColor: `${state.header_text}15`,
                }}
              >
                <div className="flex items-center gap-2.5">
                  {state.logo_url ? (
                    <img src={state.logo_url} alt="Logo" className="h-8 w-8 rounded-lg object-cover" />
                  ) : (
                    <div
                      className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold"
                      style={{ backgroundColor: `${state.primary_color}20`, color: state.primary_color, border: `1px solid ${state.primary_color}50` }}
                    >
                      AR
                    </div>
                  )}
                  <span className="text-sm font-bold tracking-wider" style={{ color: state.primary_color }}>
                    A.R CONSERTO
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs opacity-70">Serviços</span>
                  <span className="text-xs opacity-70">Produtos</span>
                  <span className="text-xs opacity-70">Contato</span>
                  <div
                    className="flex h-7 w-7 items-center justify-center rounded-full"
                    style={{ backgroundColor: state.button_background, color: state.button_text }}
                  >
                    <ShoppingBag className="h-3.5 w-3.5" />
                  </div>
                </div>
              </div>

              {/* Hero Carousel */}
              <div className="relative" style={{ aspectRatio: "2.4 / 1" }}>
                {state.banner_image_url ? (
                  <img src={state.banner_image_url} alt="Banner" className="absolute inset-0 h-full w-full object-cover" />
                ) : (
                  <div
                    className="absolute inset-0 flex items-center justify-center"
                    style={{ background: `linear-gradient(135deg, ${state.background_color} 0%, ${state.header_background} 100%)` }}
                  >
                    <div
                      className="flex h-16 w-16 items-center justify-center rounded-2xl"
                      style={{ backgroundColor: `${state.accent_color}20`, color: state.accent_color }}
                    >
                      <Wrench className="h-8 w-8" />
                    </div>
                  </div>
                )}
                <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(0,0,0,0.8) 0%, transparent 60%)" }} />
                <div className="absolute bottom-0 left-0 right-0 p-5">
                  <h3 className="font-bebas text-2xl tracking-widest text-white drop-shadow-lg">
                    CONSERTO DE ELETRODOMÉSTICOS
                  </h3>
                  <p className="mt-1.5 text-sm text-white/70">Linha branca, pequenos eletrodomésticos e mais.</p>
                  <div
                    className="mt-2.5 inline-block rounded-lg px-4 py-1.5 text-xs font-bold"
                    style={{ backgroundColor: state.button_background, color: state.button_text }}
                  >
                    {state.discount_badge_text || "Saiba Mais"}
                  </div>
                </div>
                {/* Indicadores */}
                <div className="absolute bottom-3 right-4 flex gap-1.5">
                  <div className="h-1.5 w-5 rounded-full" style={{ backgroundColor: state.primary_color }} />
                  <div className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: `${state.primary_color}40` }} />
                  <div className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: `${state.primary_color}40` }} />
                </div>
              </div>

              {/* Corpo - Card de Serviço + Botão */}
              <div className="p-5 space-y-4">
                <p className="text-xs uppercase tracking-widest font-mono" style={{ color: state.text_muted }}>
                  Serviços em Destaque
                </p>

                <div
                  className="rounded-xl border p-4"
                  style={{ backgroundColor: state.card_background, borderColor: state.card_border, color: state.card_text }}
                >
                  <div className="flex flex-wrap gap-2 mb-2.5">
                    <span
                      className="px-2 py-0.5 rounded text-[10px] font-mono uppercase"
                      style={{ backgroundColor: `${state.primary_color}20`, color: state.primary_color, border: `1px solid ${state.primary_color}40` }}
                    >
                      Garantia 90 Dias
                    </span>
                    {state.discount_badge_text && (
                      <span
                        className="px-2 py-0.5 rounded text-[10px] font-bold uppercase"
                        style={{ backgroundColor: `${state.accent_color}25`, color: state.accent_color, border: `1px solid ${state.accent_color}50` }}
                      >
                        {state.discount_badge_text}
                      </span>
                    )}
                  </div>
                  <h4 className="text-sm font-bold" style={{ color: state.card_text }}>
                    Higienização de Ar-Condicionado Split
                  </h4>
                  <p className="text-xs mt-1.5" style={{ color: state.text_muted }}>
                    Limpeza química completa com bactericida e revisão preventiva.
                  </p>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-base font-bold" style={{ color: state.primary_color }}>
                      R$ 180,00
                    </span>
                    <span
                      className="rounded-lg px-3.5 py-1.5 text-xs font-bold"
                      style={{ backgroundColor: state.button_background, color: state.button_text }}
                    >
                      Agendar
                    </span>
                  </div>
                </div>

                {/* Seções (Serviços / Tecnologia Avançada) */}
                <div className="space-y-3 pt-1">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <div className="h-px w-8 rounded" style={{ backgroundColor: state.services_color }} />
                      <span className="font-mono text-[10px] tracking-widest uppercase" style={{ color: state.services_color }}>
                        Serviços
                      </span>
                      <Wrench className="h-3.5 w-3.5" style={{ color: state.icon_color }} />
                    </div>
                    <div className="mt-1.5 h-px w-full" style={{ background: `linear-gradient(90deg, transparent, ${state.services_color}50, transparent)` }} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2.5">
                      <div className="h-px w-8 rounded" style={{ backgroundColor: state.inverter_color }} />
                      <span className="font-mono text-[10px] tracking-widest uppercase" style={{ color: state.inverter_color }}>
                        Tecnologia Avançada
                      </span>
                      <Cpu className="h-3.5 w-3.5" style={{ color: state.icon_color }} />
                    </div>
                    <div className="mt-1.5 h-px w-full" style={{ background: `linear-gradient(90deg, transparent, ${state.inverter_color}50, transparent)` }} />
                  </div>
                </div>

                {/* Botão principal */}
                <button
                  className="w-full rounded-lg py-2.5 text-sm font-bold"
                  style={{ backgroundColor: state.button_background, color: state.button_text }}
                >
                  Solicitar Orçamento Grátis
                </button>
              </div>

              {/* Footer */}
              <div
                className="px-5 py-4 border-t"
                style={{ backgroundColor: state.footer_background, color: state.footer_text, borderColor: `${state.footer_text}10` }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold"
                      style={{ backgroundColor: `${state.primary_color}20`, color: state.primary_color }}
                    >
                      AR
                    </div>
                    <span className="text-xs font-bold" style={{ color: state.footer_text }}>
                      A.R Consertos
                    </span>
                  </div>
                  <div className="flex gap-4">
                    <span className="text-[11px] opacity-60">Privacidade</span>
                    <span className="text-[11px] opacity-60">Termos</span>
                    <span className="text-[11px] opacity-60">Contato</span>
                  </div>
                </div>
                <p className="mt-2.5 text-[10px] opacity-40">
                  © 2026 AR Consertos. Todos os direitos reservados.
                </p>
              </div>
            </div>
            </div>

            <div className="rounded-xl bg-blue-950/30 border border-blue-900/50 p-3 flex gap-2.5 text-xs text-blue-200">
              <Info className="w-4 h-4 shrink-0 text-blue-400 mt-0.5" />
              <span>
                A pré-visualização usa os valores acima em tempo real. As alterações entram em vigor após salvar.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* Calcula cor de texto preta ou branca baseado no brilho do fundo (W3C) */
function getContrastColor(hex: string): string {
  const h = hex.replace("#", "");
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5 ? "#000000" : "#ffffff";
}
