"use client";

import React, { useState, useEffect, useRef } from "react";
import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";
import { Megaphone, Calendar, X, Sparkles } from "lucide-react";

/* Calcula branco ou preto conforme o brilho da cor (mesmo critério do painel) */
function contrastOn(hex: string): string {
  if (!hex) return "#ffffff";
  let h = hex.replace("#", "");
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (h.length !== 6) return "#ffffff";
  const r = parseInt(h.substring(0, 2), 16) / 255;
  const g = parseInt(h.substring(2, 4), 16) / 255;
  const b = parseInt(h.substring(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.5 ? "#000000" : "#ffffff";
}

/**
 * Faixa promocional do topo.
 * Deve ser renderizada DENTRO do <header> para ficar presa no topo.
 */
export function SeasonalBanner() {
  const { settings, activeTheme } = useSeasonalTheme();
  const bannerRef = useRef<HTMLDivElement>(null);

  const showBanner = settings?.banner_enabled && !!settings?.banner_text;

  // Atualiza a variável CSS --banner-height quando o banner é renderizado
  useEffect(() => {
    if (showBanner && bannerRef.current) {
      const height = bannerRef.current.offsetHeight;
      document.documentElement.style.setProperty("--banner-height", `${height}px`);
    } else {
      document.documentElement.style.setProperty("--banner-height", "0px");
    }
  }, [showBanner]);

  if (!settings) return null;

  if (!showBanner) return null;

  const bannerBg = settings.banner_bg_color || "#9333ea";
  const bannerFg = contrastOn(bannerBg);

  return (
    <div
      ref={bannerRef}
      style={{ backgroundColor: bannerBg, color: bannerFg }}
      className="text-center py-2 px-4 text-xs sm:text-sm font-semibold tracking-wide shadow-md flex items-center justify-center gap-2 transition-colors duration-300"
    >
      {activeTheme === "black_friday" ? (
        <span className="inline-block animate-pulse">🔥</span>
      ) : activeTheme === "christmas" ? (
        <Sparkles className="w-4 h-4 shrink-0 animate-spin-slow" style={{ color: bannerFg }} />
      ) : (
        <Megaphone className="w-4 h-4 shrink-0 opacity-90" style={{ color: bannerFg }} />
      )}
      <span>{settings.banner_text}</span>
    </div>
  );
}

/**
 * Aviso de expediente flutuante (canto inferior esquerdo).
 * Deve ser renderizado FORA do <header> (para o position:fixed funcionar
 * corretamente, já que o backdrop-filter do header cria novo containing block).
 */
export function HolidayNotice() {
  const { settings } = useSeasonalTheme();
  const [closedNotice, setClosedNotice] = useState(false);

  if (!settings) return null;
  if (!settings.holiday_notice || closedNotice) return null;

  return (
    <div
      className="fixed bottom-4 left-4 z-[400] max-w-sm rounded-xl border-2 shadow-2xl px-4 py-3 flex items-start gap-2.5"
      style={{
        backgroundColor: "var(--site-card-bg, #161616)",
        borderColor: "var(--site-icon-color, var(--brand-accent, #E30613))",
        color: "var(--site-text-primary, #ffffff)",
      }}
    >
      <Calendar
        className="w-4 h-4 shrink-0 mt-0.5"
        style={{ color: "var(--site-icon-color, var(--brand-accent))" }}
      />
      <div className="flex-1 min-w-0">
        <p
          className="text-[11px] font-semibold uppercase tracking-wider mb-0.5"
          style={{ color: "var(--site-icon-color, var(--brand-accent))" }}
        >
          Aviso
        </p>
        <p className="text-xs leading-relaxed" style={{ color: "var(--site-card-text, var(--site-text-primary))" }}>
          {settings.holiday_notice}
        </p>
      </div>
      <button
        onClick={() => setClosedNotice(true)}
        aria-label="Fechar aviso"
        className="shrink-0 p-1 rounded-md hover:bg-white/10 transition-colors"
        style={{ color: "var(--site-text-muted)" }}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
