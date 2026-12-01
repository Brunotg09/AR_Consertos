"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Cookie, Settings } from "lucide-react";
import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";

const COOKIE_KEY = "ar_conserto_cookie_consent";

interface CookieConsent {
  essential: boolean;
  analytics: boolean;
  date: string;
}

function getStoredConsent(): CookieConsent | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = localStorage.getItem(COOKIE_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

function saveConsent(consent: CookieConsent) {
  localStorage.setItem(COOKIE_KEY, JSON.stringify(consent));
  localStorage.setItem(
    "ar_consertos_cookie_consent",
    consent.analytics ? "accepted" : "rejected"
  );
  window.dispatchEvent(new Event("cookie-consent-changed"));
}

export function CookieBanner() {
  const [visible, setVisible] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const { settings } = useSeasonalTheme();
  const accent = settings?.accent_color || "#E30613";
  const primary = settings?.primary_color || "#C9A84C";
  const textColor = "var(--brand-text-color)";
  const mutedColor = "rgba(var(--brand-text-color-rgb), 0.5)";

  useEffect(() => {
    const consent = getStoredConsent();
    if (!consent) {
      const timer = setTimeout(() => setVisible(true), 1500);
      return () => clearTimeout(timer);
    }
  }, []);

  function acceptAll() {
    saveConsent({ essential: true, analytics: true, date: new Date().toISOString() });
    setVisible(false);
  }

  function acceptEssential() {
    saveConsent({ essential: true, analytics: false, date: new Date().toISOString() });
    setVisible(false);
  }

  function saveCustom() {
    saveConsent({ essential: true, analytics, date: new Date().toISOString() });
    setVisible(false);
  }

  function openSettings() {
    const consent = getStoredConsent();
    if (consent) setAnalytics(consent.analytics);
    setCustomOpen(true);
    setVisible(true);
  }

  useEffect(() => {
    (window as any).openCookieSettings = openSettings;
  }, []);

  if (!visible) return null;

  return (
    <div
      className="fixed bottom-0 left-0 right-0 z-[500] border-t border-white/10"
      style={{ backgroundColor: "rgba(17,17,17,0.95)" }}
    >
      <div className="mx-auto flex max-w-[1280px] flex-col items-center gap-5 px-4 py-5 sm:flex-row sm:items-center sm:gap-5 sm:px-6 lg:px-8">
        {/* Texto */}
        <div className="flex-1 min-w-[280px]">
          <div className="mb-1.5 flex items-center gap-2">
            <Cookie className="h-4 w-4" style={{ color: primary }} />
            <h4 className="font-bebas text-lg tracking-wide" style={{ color: textColor }}>
              Este site utiliza cookies
            </h4>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: mutedColor }}>
            Utilizamos cookies para melhorar sua experiência, funcionalidades do site e
            estatísticas de acesso. Ao continuar navegando, você concorda com nossa{" "}
            <Link href="/politica-de-privacidade" className="underline hover:text-white transition-colors" style={{ color: primary }}>
              Política de Privacidade
            </Link>.
          </p>
        </div>

        {/* Botões */}
        <div className="flex flex-wrap gap-2.5">
          <button
            onClick={acceptAll}
            className="rounded-lg px-5 py-2.5 text-xs font-bold text-white transition-all hover:brightness-110"
            style={{
              backgroundColor: accent,
              color: settings?.button_text || "#ffffff",
            }}
          >
            Aceitar Todos
          </button>
          <button
            onClick={acceptEssential}
            className="rounded-lg border px-5 py-2.5 text-xs font-bold transition-all hover:bg-white/5"
            style={{
              borderColor: primary,
              color: primary,
            }}
          >
            Apenas Essenciais
          </button>
          <button
            onClick={() => setCustomOpen(!customOpen)}
            className="rounded-lg border border-white/15 bg-white/[0.06] px-5 py-2.5 text-xs font-bold transition-all hover:bg-white/10"
            style={{ color: mutedColor }}
          >
            <Settings className="mr-1.5 inline h-3.5 w-3.5" style={{ color: mutedColor }} />
            Personalizar
          </button>
        </div>
      </div>

      {/* Painel de personalização */}
      {customOpen && (
        <div className="mx-auto max-w-[1280px] border-t border-white/[0.06] px-4 pt-4 pb-2 sm:px-6 lg:px-8">
          <div className="space-y-1">
            {/* Essenciais */}
            <div className="flex items-center justify-between py-2.5">
              <div>
                <span className="text-sm" style={{ color: mutedColor }}>Cookies Essenciais</span>
                <p className="text-[11px]" style={{ color: mutedColor }}>
                  Necessários para o funcionamento do site (sessão, carrinho, login)
                </p>
              </div>
              <div
                className="relative h-[22px] w-[40px] cursor-not-allowed rounded-full opacity-50"
                style={{ backgroundColor: accent }}
              >
                <div className="absolute left-[22px] top-[2px] h-[18px] w-[18px] rounded-full bg-white" />
              </div>
            </div>
            {/* Analytics */}
            <div className="flex items-center justify-between py-2.5">
              <div>
                <span className="text-sm" style={{ color: mutedColor }}>Cookies de Analytics</span>
                <p className="text-[11px]" style={{ color: mutedColor }}>
                  Estatísticas de uso para melhorar o site
                </p>
              </div>
              <button
                onClick={() => setAnalytics(!analytics)}
                className={`relative h-[22px] w-[40px] rounded-full transition-colors ${
                  analytics ? "" : "bg-white/10"
                }`}
                style={analytics ? { backgroundColor: accent } : {}}
              >
                <div
                  className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-white transition-transform ${
                    analytics ? "translate-x-[22px]" : "translate-x-[2px]"
                  }`}
                />
              </button>
            </div>
          </div>
          <div className="mt-3 flex justify-end pb-2">
            <button
              onClick={saveCustom}
              className="rounded-lg px-4 py-2 text-xs font-bold text-white transition-all hover:brightness-110"
              style={{
                backgroundColor: accent,
                color: settings?.button_text || "#ffffff",
              }}
            >
              Salvar Preferências
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
