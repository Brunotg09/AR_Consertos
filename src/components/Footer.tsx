"use client";

import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";
import { ArrowRight, Clock, Instagram, Mail, MapPin, Phone } from "lucide-react";
import Link from "next/link";

export function Footer() {
  const { settings } = useSeasonalTheme();
  const primary = settings?.primary_color || "#C9A84C";
  const accent = settings?.accent_color || "#E30613";
  /* Ícones por função — cores distintas, todas vindo do tema */
  const goldColor = "var(--brand-primary, #C9A84C)"; // endereço / e-mail / horário
  const redColor = "var(--brand-accent, #E30613)"; // telefone / instagram
  const iconColor = "var(--site-icon-color, #E30613)"; // cookies (Cor dos Ícones)
  const textColor = "var(--site-footer-text, var(--site-text-primary))";
  const mutedColor = "color-mix(in srgb, var(--site-footer-text, var(--site-text-primary)) 60%, transparent)";
  const footerBg = settings?.footer_background || "var(--site-footer-bg)";
  const footerText = settings?.footer_text || "var(--site-footer-text)";

  /* Converte #RRGGBB -> "r,g,b" para rgba() */
  function hexToRgb(hex: string) {
    const h = hex.replace("#", "");
    const bigint = parseInt(h, 16);
    return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255].join(", ");
  }

  return (
    <footer
      style={{
        backgroundColor: footerBg,
        color: footerText,
      }}
    >
      {/* Gradient top border */}
      <div
        className="h-[2px] w-full"
        style={{
          background: `linear-gradient(90deg, transparent 0%, var(--brand-accent) 20%, var(--brand-primary) 50%, var(--brand-accent) 80%, transparent 100%)`,
          opacity: 0.6,
        }}
      />

      {/* Faixa superior — info com fundo levemente diferente */}
      <div
        style={{
          backgroundColor: "rgba(var(--brand-text-color-rgb,255,255,255),0.02)",
          borderBottom: "1px solid rgba(var(--brand-text-color-rgb,255,255,255),0.04)",
        }}
      >
        <div className="mx-auto px-4 py-5 sm:px-6 lg:px-8 ">
          <div className="flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-[14px] sm:justify-between">
            <div className="flex items-center gap-2" style={{ color: mutedColor }}>
              <MapPin className="h-3.5 w-3.5" style={{ color: goldColor }} />
              <span style={{ color: textColor }}>Itabaiana/SE</span>
            </div>
            <div className="flex items-center gap-2" style={{ color: mutedColor }}>
              <Mail className="h-3.5 w-3.5" style={{ color: goldColor }} />
              <a
                href="mailto:contato@arconsertos.com.br"
                className="hover:text-white hover:underline transition-colors"
                style={{ color: textColor }}
              >
                contato@arconsertos.com.br
              </a>
            </div>
            <div className="flex items-center gap-2" style={{ color: mutedColor }}>
              <Clock className="h-3.5 w-3.5" style={{ color: goldColor }} />
              <span style={{ color: textColor }}>Seg - Sex: 8h às 18h | Sáb: 8h às 12h</span>
            </div>
          </div>
        </div>
      </div>

      {/* Faixa principal — contato */}
      <div className="mx-auto px-4 py-14 sm:px-6 lg:px-8">
        <div className="flex flex-col items-center justify-between gap-10 sm:flex-row">
          {/* Esquerda: badge contato premium */}
          <div className="flex items-center gap-3">
            <a
              href="tel:+5579999446596"
              className="group flex items-center gap-2.5 rounded-xl px-5 py-2.5 text-sm font-bold transition-all duration-300 hover:-translate-y-0.5 hover:scale-[1.02]"
              style={{
                background: `linear-gradient(135deg, var(--brand-accent) 0%, color-mix(in srgb, var(--brand-accent) 70%, black) 100%)`,
                boxShadow: `0 4px 14px rgba(${hexToRgb(accent)},0.35), 0 1px 2px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.15)`,
                color: settings?.button_text || "#ffffff",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.boxShadow = `0 8px 28px rgba(${hexToRgb(accent)},0.5), 0 2px 4px rgba(0,0,0,0.25), inset 0 1px 0 rgba(255,255,255,0.2)`;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.boxShadow = `0 4px 14px rgba(${hexToRgb(accent)},0.35), 0 1px 2px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.15)`;
              }}
            >
              <Phone className="h-4 w-4" style={{ color: settings?.button_text || "#ffffff" }} />
              CONTATO
              <ArrowRight className="h-3.5 w-3.5 opacity-70 transition-transform group-hover:translate-x-0.5" />
            </a>
          </div>

          {/* Centro: nome + telefone */}
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:gap-6">
            <span className="font-montserrat text-xl font-bold tracking-tight" style={{ color: textColor }}>
              ANTHONY
            </span>
            <div className="flex items-center gap-2">
              <Phone className="h-4 w-4" style={{ color: redColor }} />
              <a
                href="tel:+5579999446596"
                className="font-inter text-sm hover:underline transition-colors"
                style={{ color: textColor }}
              >
                (79) 9 9944-6596
              </a>
            </div>
          </div>

          {/* Direita: Instagram com hover roxo */}
          <a
            href="https://instagram.com/A.RCONSERTOS"
            target="_blank"
            rel="noopener noreferrer"
            className="group flex items-center gap-2.5 transition-all duration-200 hover:scale-110"
          >
            <Instagram className="h-6 w-6 transition-colors duration-200" style={{ color: redColor }} />
            <span className="font-inter text-sm transition-colors" style={{ color: textColor }}>
              @A.RCONSERTOS
            </span>
          </a>
        </div>
      </div>

      {/* Faixa inferior — copyright */}
      <div
        className="border-t border-white/[0.04]"
        style={{
          backgroundColor: "rgba(0,0,0,0.15)",
          borderColor: "rgba(var(--brand-text-color-rgb,255,255,255),0.04)",
        }}
      >
        <div className="mx-auto px-4 py-5 sm:px-6 lg:px-8">
          <div className="flex flex-col items-center justify-between gap-3 text-[11px] sm:flex-row" style={{ color: mutedColor }}>
            <span style={{ color: textColor }}>© 2026 AR Consertos · Todos os direitos reservados</span>
            <div className="flex flex-wrap items-center justify-center gap-3 sm:ml-auto">
              <button
                onClick={() => (window as any).openCookieSettings?.()}
                className="transition-colors hover:text-white hover:underline"
                style={{ color: iconColor }}
              >
                🍪 Configurar Cookies
              </button>
              <Link
                href="/politica-de-privacidade"
                className="transition-colors hover:text-white hover:underline"
                style={{ color: textColor }}
              >
                Política de Privacidade (LGPD)
              </Link>
              <Link
                href="/termos-de-uso"
                className="transition-colors hover:text-white hover:underline"
                style={{ color: textColor }}
              >
                Termos de Uso
              </Link>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
