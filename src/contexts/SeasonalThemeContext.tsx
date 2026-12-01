"use client";

import { supabase } from "@/lib/supabase";
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

export type ThemeType = "default" | "black_friday" | "christmas" | "custom";

export interface SiteSettings {
  id: number;
  active_theme: ThemeType;
  banner_enabled: boolean;
  banner_text: string | null;
  banner_bg_color: string | null;
  discount_badge_text: string | null;
  holiday_notice: string | null;
  /* Personalização completa de cores */
  primary_color: string | null;
  accent_color: string | null;
  logo_url: string | null;
  banner_image_url: string | null;
  background_color: string | null;
  header_background: string | null;
  header_text: string | null;
  footer_background: string | null;
  footer_text: string | null;
  card_background: string | null;
  card_text: string | null;
  card_border: string | null;
  button_background: string | null;
  button_text: string | null;
  text_primary: string | null;
  text_muted: string | null;
  icon_color: string | null;
  services_color: string | null;
  inverter_color: string | null;
  updated_at?: string;
}

interface SeasonalThemeContextType {
  settings: SiteSettings | null;
  activeTheme: ThemeType;
  loading: boolean;
  refreshSettings: () => Promise<void>;
}

/* Converte #RRGGBB -> "r,g,b" para rgba() */
function hexToRgb(hex: string) {
  const h = hex.replace("#", "");
  const bigint = parseInt(h, 16);
  return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255].join(", ");
}

/* Calcula a cor de texto ideal (branco ou preto) com base no brilho da cor */
function getContrastColor(hex: string): "white" | "black" {
  if (!hex) return "white";
  let h = hex.replace("#", "");
  // Se for rgba/rgb, extrair os valores
  if (h.startsWith("rgb")) {
    const match = hex.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (match) {
      const r = parseInt(match[1]) / 255;
      const g = parseInt(match[2]) / 255;
      const b = parseInt(match[3]) / 255;
      const toLinear = (c: number) =>
        c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
      return luminance > 0.5 ? "black" : "white";
    }
    return "white";
  }
  // Se for hex de 3 dígitos, expandir
  if (h.length === 3) {
    h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  }
  if (h.length !== 6) return "white";
  const r = parseInt(h.substring(0, 2), 16) / 255;
  const g = parseInt(h.substring(2, 4), 16) / 255;
  const b = parseInt(h.substring(4, 6), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.5 ? "black" : "white";
}

/* Retorna a cor de texto escolhida pelo usuário; se vazia, auto-detecta pelo fundo */
function resolveTextColor(manual: string | null | undefined, bg: string | null | undefined, fallback: string): string {
  // Respeita exatamente a cor escolhida (inclusive #ffffff e #000000)
  if (manual && manual.trim() !== "") {
    return manual;
  }
  // Sem cor manual → auto-detectar pelo fundo
  return getContrastColor(bg || "#111111") === "white" ? "#ffffff" : "#000000";
}

const defaultSettings: SiteSettings = {
  id: 1,
  active_theme: "default",
  banner_enabled: false,
  banner_text: "",
  banner_bg_color: "#9333ea",
  discount_badge_text: "",
  holiday_notice: "",
  primary_color: "#C9A84C",
  accent_color: "#E30613",
  logo_url: null,
  banner_image_url: null,
  background_color: "#0d1f2d",
  header_background: "#1a1a1a",
  header_text: "#ffffff",
  footer_background: "#0d1f2d",
  footer_text: "#ffffff",
  card_background: "rgba(34, 34, 34, 0.9)",
  card_text: "#ffffff",
  card_border: "rgba(255,255,255,0.1)",
  button_background: "#E30613",
  button_text: "#ffffff",
  text_primary: "#ffffff",
  text_muted: "rgba(255,255,255,0.5)",
  icon_color: "#E30613",
  services_color: "#E30613",
  inverter_color: "#8B5CF6",
};

const SeasonalThemeContext = createContext<SeasonalThemeContextType>({
  settings: defaultSettings,
  activeTheme: "default",
  loading: true,
  refreshSettings: async () => {},
});

export function SeasonalThemeProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<SiteSettings | null>(defaultSettings);
  const [loading, setLoading] = useState(true);

  const fetchSettings = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from("site_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();

      if (!error && data) {
        setSettings(data as SiteSettings);
      }
    } catch (err) {
      console.warn("Não foi possível carregar configurações de tema:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings();

    const handleFocus = () => {
      fetchSettings();
    };
    window.addEventListener("focus", handleFocus);

    const isPrivateArea =
      typeof window !== "undefined" &&
      window.location.pathname.startsWith("/private");

    let channel: ReturnType<typeof supabase.channel> | null = null;

    if (isPrivateArea) {
      channel = supabase
        .channel("site_settings_theme_changes")
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "site_settings",
            filter: "id=eq.1",
          },
          (payload) => {
            if (payload.new) {
              setSettings(payload.new as SiteSettings);
            }
          }
        )
        .subscribe();
    }

    return () => {
      window.removeEventListener("focus", handleFocus);
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [fetchSettings]);

  // Aplicar classe de tema e TODAS as variáveis CSS no :root
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.classList.remove("theme-black-friday", "theme-christmas", "theme-custom");

    if (settings?.active_theme === "black_friday") {
      root.classList.add("theme-black-friday");
    } else if (settings?.active_theme === "christmas") {
      root.classList.add("theme-christmas");
    } else if (settings?.active_theme === "custom") {
      root.classList.add("theme-custom");
    }

    if (settings) {
      const primary = settings.primary_color || "#C9A84C";
      const primaryRgb = hexToRgb(primary);
      const accentRgb = hexToRgb(settings.accent_color || "#E30613");
      const textColor = getContrastColor(primary);

      /* --- Cores da marca --- */
      root.style.setProperty("--brand-primary", primary);
      root.style.setProperty("--brand-primary-rgb", primaryRgb);
      root.style.setProperty("--brand-accent", settings.accent_color || "#E30613");
      root.style.setProperty("--brand-accent-rgb", accentRgb);
      root.style.setProperty("--brand-text-color", textColor);
      root.style.setProperty("--brand-text-color-rgb", textColor === "white" ? "255, 255, 255" : "0, 0, 0");

      /* --- Cores completas do site público --- */
      /* Só aplica se o usuário definiu; senão deixa o CSS do tema valer */
      if (settings.background_color) {
        root.style.setProperty("--site-bg", settings.background_color);
        root.style.setProperty("--site-bg-rgb", hexToRgb(settings.background_color));
      } else {
        root.style.removeProperty("--site-bg");
        root.style.removeProperty("--site-bg-rgb");
      }
      if (settings.header_background) {
        root.style.setProperty("--site-header-bg", settings.header_background);
        root.style.setProperty("--site-header-bg-rgb", hexToRgb(settings.header_background));
      } else {
        root.style.removeProperty("--site-header-bg");
        root.style.removeProperty("--site-header-bg-rgb");
      }
      if (settings.header_text) {
        root.style.setProperty("--site-header-text", resolveTextColor(settings.header_text, settings.header_background, "#ffffff"));
      } else {
        root.style.removeProperty("--site-header-text");
      }
      if (settings.footer_background) {
        root.style.setProperty("--site-footer-bg", settings.footer_background);
        root.style.setProperty("--site-footer-bg-rgb", hexToRgb(settings.footer_background));
      } else {
        root.style.removeProperty("--site-footer-bg");
        root.style.removeProperty("--site-footer-bg-rgb");
      }
      if (settings.footer_text) {
        root.style.setProperty("--site-footer-text", resolveTextColor(settings.footer_text, settings.footer_background, "#ffffff"));
      } else {
        root.style.removeProperty("--site-footer-text");
      }
      if (settings.card_background) {
        root.style.setProperty("--site-card-bg", settings.card_background);
      } else {
        root.style.removeProperty("--site-card-bg");
      }
      if (settings.card_text) {
        root.style.setProperty("--site-card-text", resolveTextColor(settings.card_text, settings.card_background, "#ffffff"));
      } else {
        root.style.removeProperty("--site-card-text");
      }
      if (settings.card_border) {
        root.style.setProperty("--site-card-border", settings.card_border);
      } else {
        root.style.removeProperty("--site-card-border");
      }
      if (settings.button_background) {
        root.style.setProperty("--site-btn-bg", settings.button_background);
      } else {
        root.style.removeProperty("--site-btn-bg");
      }
      if (settings.button_text) {
        root.style.setProperty("--site-btn-text", resolveTextColor(settings.button_text, settings.button_background, "#ffffff"));
      } else {
        root.style.removeProperty("--site-btn-text");
      }
      if (settings.text_primary) {
        root.style.setProperty("--site-text-primary", resolveTextColor(settings.text_primary, settings.background_color, "#ffffff"));
      } else {
        root.style.removeProperty("--site-text-primary");
      }
      if (settings.text_muted) {
        root.style.setProperty("--site-text-muted", settings.text_muted);
      } else {
        root.style.removeProperty("--site-text-muted");
      }
      if (settings.icon_color) {
        root.style.setProperty("--site-icon-color", settings.icon_color);
      } else {
        root.style.removeProperty("--site-icon-color");
      }
      if (settings.services_color) {
        root.style.setProperty("--section-services-accent", settings.services_color);
        root.style.setProperty("--section-services-accent-rgb", hexToRgb(settings.services_color));
      } else {
        root.style.removeProperty("--section-services-accent");
        root.style.removeProperty("--section-services-accent-rgb");
      }
      if (settings.inverter_color) {
        root.style.setProperty("--section-inverter-accent", settings.inverter_color);
        root.style.setProperty("--section-inverter-accent-rgb", hexToRgb(settings.inverter_color));
      } else {
        root.style.removeProperty("--section-inverter-accent");
        root.style.removeProperty("--section-inverter-accent-rgb");
      }

      /* Imagens */
      if (settings.logo_url) {
        root.style.setProperty("--brand-logo", settings.logo_url);
      } else {
        root.style.removeProperty("--brand-logo");
      }
     if (settings.banner_image_url) {
  root.style.setProperty(
    "--brand-banner-image",
    `url("${settings.banner_image_url}")`
  );
} else {
  root.style.removeProperty("--brand-banner-image");
}
    }
  }, [settings]);

  const activeTheme: ThemeType = settings?.active_theme || "default";

  return (
    <SeasonalThemeContext.Provider
      value={{
        settings,
        activeTheme,
        loading,
        refreshSettings: fetchSettings,
      }}
    >
      {children}
    </SeasonalThemeContext.Provider>
  );
}

export function useSeasonalTheme() {
  return useContext(SeasonalThemeContext);
}
