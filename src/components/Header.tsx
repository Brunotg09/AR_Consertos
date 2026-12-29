"use client";

import { HolidayNotice, SeasonalBanner } from "@/components/SeasonalBanner";
import { useCart } from "@/contexts/CartContext";
import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";
import { useAuth } from "@/hooks/useAuth";
import { useServices } from "@/hooks/useServices";
import { buildSearchUrl } from "@/lib/searchUrl";
import { serviceUrl } from "@/lib/slugify";
import {
  Award,
  Banknote,
  Building2,
  Cpu,
  CreditCard,
  History,
  Home,
  Instagram,
  LogOut,
  Mail,
  Menu,
  Phone,
  QrCode,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Tag,
  User,
  Wrench,
  X
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

/* useLayoutEffect no client (mede antes do paint, sem "flash"), useEffect no SSR.
   Evita o warning de useLayoutEffect no servidor. */
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

const publicNavLinks = [
  { href: "/", label: "Início", icon: Home },
  { href: "/servicos", label: "Serviços Gerais", icon: Wrench },
  { href: "/inverter", label: "Eletrônica Inverter", icon: Cpu },
  { href: "/produtos", label: "Produtos", icon: ShoppingBag },
  { href: "#", label: "Promoções", icon: Tag },
  { href: "/contato", label: "Contato", icon: Mail },
];

const authNavLinks = [
  { href: "/minha-conta", label: "Minha Conta", icon: User },
  { href: "/historico", label: "Histórico", icon: History },
];

/* Converte #RRGGBB -> "r,g,b" para rgba() */
function hexToRgb(hex: string) {
  const h = hex.replace("#", "");
  const bigint = parseInt(h, 16);
  return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255].join(", ");
}

export function Header() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [mounted, setMounted] = useState(false);
  const { user, isAdmin, userRole, partnerId, signOut } = useAuth();
  const { totalItems } = useCart();
  const { settings } = useSeasonalTheme();
  const headerRef = useRef<HTMLElement>(null);

  const brandPrimary = settings?.primary_color || "#C9A84C";
  const brandLogoUrl = settings?.logo_url || null;
  const textColor = "var(--site-header-text)";
  const mutedColor = "var(--site-text-muted)";

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    window.addEventListener("scroll", onScroll);
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  /* Sincroniza --header-height com a altura REAL do header (banner promocional
     + barra principal + chips). O <main> usa esse valor como padding-top, então
     o hero fica sempre colado embaixo do header, em qualquer tela/proporção.
     ResizeObserver re-mede sozinho quando o header muda (banner carrega, chips,
     resize). Só aplica no topo da página (scrollY <= 10): quando rolando os
     chips colapsam e atualizar o padding aí faria o conteúdo "pular". */
  useIsomorphicLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;

    const sync = () => {
      document.documentElement.style.setProperty(
        "--header-height",
        `${header.offsetHeight}px`
      );
    };

    sync(); // medição inicial
    const t1 = setTimeout(sync, 300); // banner promocional monta (settings assíncrono)
    const t2 = setTimeout(sync, 900); // garantia após transições

    const ro = new ResizeObserver(() => {
      if (window.scrollY <= 10) sync();
    });
    ro.observe(header);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      ro.disconnect();
    };
  }, [settings]);

  useEffect(() => {
    if (drawerOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  const handleSignOut = async () => {
    await signOut();
    setDrawerOpen(false);
  };

  return (
    <>
      <header
        ref={headerRef}
        className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
          scrolled ? "shadow-[0_8px_32px_rgba(0,0,0,0.5)]" : ""
        }`}
        style={{
          backgroundColor: scrolled ? "rgba(var(--site-header-bg-rgb,26,26,26),0.88)" : "var(--site-header-bg)",
          color: "var(--site-header-text)",
          backdropFilter: scrolled ? "blur(20px) saturate(140%)" : "none",
          WebkitBackdropFilter: scrolled ? "blur(20px) saturate(140%)" : "none",
        }}
      >
        <SeasonalBanner />
        {/* Noise texture overlay */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
            backgroundRepeat: "repeat",
            backgroundSize: "128px 128px",
          }}
        />

        {/* Linha principal */}
        <div className="relative mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between py-4">
            {/* Esquerda: logo com imagem */}
            <Link href="/" className="flex shrink-0 items-center gap-2 sm:gap-3">
              <div
                className="relative flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border-[2.5px] transition-all duration-300 hover:scale-105 sm:h-16 sm:w-16"
                style={{
                  borderColor: brandPrimary,
                  boxShadow: `0 0 20px rgba(${hexToRgb(brandPrimary)},0.25), 0 0 40px rgba(${hexToRgb(brandPrimary)},0.1), inset 0 0 12px rgba(${hexToRgb(brandPrimary)},0.08)`,
                }}
              >
                <Image
                  src={brandLogoUrl || "/logo_ArConsertos.webp"}
                  alt="AR Consertos"
                  width={64}
                  height={64}
                  className="h-full w-full object-cover"
                  priority
                />
              </div>
              <span
                className="hidden font-oswald text-[14px] tracking-[0.2em] sm:block"
                style={{ color: "var(--site-text-muted)" }}
              >
                DESDE 2017
              </span>
            </Link>

            {/* Centro: branding */}
            <div className="flex min-w-0 flex-1 flex-col items-center px-2 sm:px-4">
              <div className="flex items-baseline gap-1 sm:gap-1.5">
                <span
                  className="truncate font-montserrat text-lg font-black tracking-tight sm:text-4xl"
                 
                >
                  A.R
                </span>
                <span className="truncate font-montserrat text-lg font-black tracking-tight text-white sm:text-4xl">
                  CONSERTOS
                </span>
              </div>
              <div className="flex items-center gap-1 sm:gap-2">
                <span
                  className="hidden font-inter text-[12px] italic sm:block"
                  style={{ color: "var(--site-text-muted)" }}
                >
                  TÉCNICO
                </span>
                <span className="text-gradient-gold hidden font-montserrat text-[12px] font-bold tracking-wide sm:block">
                  ELETRODOMÉSTICOS
                </span>
                <span
                  className="hidden rounded px-1.5 py-0.5 font-oswald text-[10px] tracking-wider text-white sm:block"
                  style={{ backgroundColor: "var(--section-inverter-accent, #8B5CF6)" }}
                >
                  INVERTER
                </span>
              </div>
            </div>

            {/* Direita: busca + carrinho + hambúrguer */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {/* Search toggle */}
              <button
                onClick={() => setSearchOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-xl transition-all duration-300 hover:scale-105 sm:h-10 sm:w-10"
                style={{
                  background: "color-mix(in srgb, var(--site-header-text, #ffffff) 8%, transparent)",
                  border: "1px solid color-mix(in srgb, var(--site-header-text, #ffffff) 12%, transparent)",
                  boxShadow: "0 2px 8px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.06)",
                }}
                aria-label="Buscar"
              >
                <Search className="h-4 w-4" style={{ color: "var(--site-icon-color, #ffffff)" }} />
              </button>

              {/* Cart */}
              <Link
                href="/carrinho"
                className="relative flex h-9 w-9 items-center justify-center rounded-xl transition-all duration-300 hover:scale-105 sm:h-10 sm:w-10"
                style={{
                  background: "color-mix(in srgb, var(--site-header-text, #ffffff) 8%, transparent)",
                  border: "1px solid color-mix(in srgb, var(--site-header-text, #ffffff) 12%, transparent)",
                  boxShadow: "0 2px 8px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.06)",
                }}
              >
                <ShoppingCart className="h-4 w-4" style={{ color: "var(--site-icon-color, #ffffff)" }} />
                {mounted && totalItems > 0 && (
                  <span
                    className="absolute -right-1 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full px-1 text-[9px] font-bold text-white"
                    style={{ backgroundColor: "var(--brand-accent)" }}
                  >
                    {totalItems}
                  </span>
                )}
              </Link>

              {/* Hambúrguer */}
              <button
                onClick={() => setDrawerOpen(true)}
                className="flex h-9 w-9 items-center justify-center rounded-xl transition-all duration-300 hover:scale-105 sm:h-10 sm:w-10"
                style={{
                  background: "color-mix(in srgb, var(--site-header-text, #ffffff) 8%, transparent)",
                  border: "1px solid color-mix(in srgb, var(--site-header-text, #ffffff) 12%, transparent)",
                  boxShadow: "0 2px 8px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.06)",
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.boxShadow = "0 4px 16px rgba(var(--brand-accent-rgb,227,6,19),0.25), 0 2px 8px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.08)";
                  e.currentTarget.style.borderColor = "rgba(var(--brand-accent-rgb,227,6,19),0.3)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.boxShadow = "0 2px 8px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.06)";
                  e.currentTarget.style.borderColor = "color-mix(in srgb, var(--site-header-text, #ffffff) 12%, transparent)";
                }}
                aria-label="Abrir menu"
              >
                <Menu className="h-5 w-5" style={{ color: "var(--site-icon-color, #ffffff)" }} />
              </button>
            </div>
          </div>
        </div>

        {/* Gradient divider */}
        <div
          className="relative h-[1px] w-full"
          style={{
            background: `linear-gradient(90deg, transparent 0%, var(--brand-accent) 20%, var(--brand-primary) 50%, var(--brand-accent) 80%, transparent 100%)`,
            opacity: 0.5,
          }}
        />

        {/* Barra de informações em chips */}
        <div
          className="relative overflow-hidden transition-all duration-300"
          style={{
            backgroundColor: "rgba(var(--site-header-bg-rgb,20,20,20),0.6)",
            maxHeight: scrolled ? "0" : "60px",
            opacity: scrolled ? 0 : 1,
          }}
        >
          <div className="mx-auto flex items-center justify-center gap-1.5 overflow-x-auto px-4 py-2 sm:justify-between sm:flex-wrap sm:gap-2">
            {/* Garantia */}
            <div
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[9px] sm:text-[10px] md:text-xs"
              style={{
                backgroundColor: "color-mix(in srgb,  #9e8c25ff 8%, transparent)",
                border: "1px solid color-mix(in srgb, #9e8c25ff 15%, transparent)",
                color: " #9e8c25ff",
              }}
            >
              <Award className="h-3 w-3" />
              <span className="font-oswald tracking-wider">GARANTIA DE 90 DIAS</span>
            </div>

            {/* Telefone */}
            <a
              href="tel:+5579999446596"
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[9px] transition-all duration-200 hover:scale-105 sm:text-[10px] md:text-xs"
              target="_blank"
              style={{
                backgroundColor: "color-mix(in srgb,  #E30613 8%, transparent)",
                border: "1px solid color-mix(in srgb,  #E30613 15%, transparent)",
                color: " #e1858bff",
              }}
            >
              <Phone className="h-3 w-3" />
              <span className="hidden sm:inline">(79) 99944-6596</span>
            </a>

            {/* Instagram */}
            <a
              href="https://instagram.com/A.RCONSERTOS"
              target="_blank"
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[9px] sm:text-[10px] md:text-xs"
              style={{
                backgroundColor: "color-mix(in srgb,  #642898ff 8%, transparent)",
                border: "1px solid color-mix(in srgb,  #642898ff 15%, transparent)",
                color: " #b78cddff",
              }}
            >
              <Instagram className="h-3 w-3" />
              <span>@A.RCONSERTOS</span>
            </a>

            {/* Pagamento - chip neutro */}
            <div
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[9px] sm:text-[10px] md:text-xs"
              style={{
                backgroundColor: "rgba(255,255,255,0.03)",
                border: "1px solid rgba(255,255,255,0.06)",
                color: "var(--site-text-muted)",
              }}
            >
              <CreditCard className="h-3 w-3" style={{ color: "#6d6d6dff" }} />
              <Banknote className="h-3 w-3" style={{ color: "#6d6d6dff" }} />
              <QrCode className="h-3 w-3" style={{ color: "#6d6d6dff" }} />
              <span className="hidden sm:inline">Cartão / PIX / Dinheiro</span>
            </div>
          </div>
        </div>
      </header>

      {/* Aviso flutuante — fora do header para fixed funcionar corretamente */}
      <HolidayNotice />

      {/* Search overlay */}
      {searchOpen && (
        <SearchOverlay query={searchQuery} setQuery={setSearchQuery} onClose={() => setSearchOpen(false)} />
      )}

      {/* Drawer */}
      {drawerOpen && (
        <>
          <div
            className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm transition-opacity"
            onClick={() => setDrawerOpen(false)}
          />
          <div
            className="fixed right-0 top-0 z-[70] h-full w-80 max-w-full transform transition-transform duration-300 ease-out shadow-2xl"
            style={{
              backgroundColor: "rgba(var(--site-header-bg-rgb,26,26,26),0.92)",
              backdropFilter: "blur(24px) saturate(150%)",
              WebkitBackdropFilter: "blur(24px) saturate(150%)",
              borderLeft: "1px solid rgba(var(--brand-text-color-rgb,255,255,255),0.06)",
            }}
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] p-5">
              <span className="font-montserrat text-lg font-bold tracking-tight" style={{ color: "var(--site-header-text)" }}>
                Menu
              </span>
              <button
                onClick={() => setDrawerOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg transition-all duration-200 hover:scale-105"
                style={{
                  background: "rgba(var(--brand-text-color-rgb,255,255,255),0.04)",
                  border: "1px solid rgba(var(--brand-text-color-rgb,255,255,255),0.06)",
                }}
                aria-label="Fechar menu"
              >
                <X className="h-4 w-4" style={{ color: "var(--site-header-text)" }} />
              </button>
            </div>

            <nav className="p-5">
              {/* Public links */}
              <ul className="space-y-1">
                {publicNavLinks.map((link) => {
                  const Icon = link.icon;
                  return (
                    <li key={link.href + link.label}>
                      <Link
                        href={link.href}
                        onClick={() => setDrawerOpen(false)}
                        className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all duration-200 hover:bg-white/[0.04] hover:text-white"
                        style={{ color: "var(--site-header-text)" }}
                      >
                        <Icon className="h-4 w-4" style={{ color: "var(--brand-primary, #C9A84C)" }} />
                        {link.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>

              {/* Auth section */}
              {user ? (
                <>
                  <div className="my-4 border-t border-white/[0.06]" />
                  <ul className="space-y-1">
                    {authNavLinks.map((link) => {
                      const Icon = link.icon;
                      return (
                        <li key={link.href + link.label}>
                          <Link
                            href={link.href}
                            onClick={() => setDrawerOpen(false)}
                            className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all duration-200 hover:bg-white/[0.04] hover:text-white"
                            style={{ color: "var(--site-header-text)" }}
                          >
                            <Icon className="h-4 w-4" style={{ color: "var(--brand-accent, #E30613)" }} />
                            {link.label}
                          </Link>
                        </li>
                      );
                    })}
                    {isAdmin && (
                      <li>
                        <Link
                          href="/private/dashboard"
                          onClick={() => setDrawerOpen(false)}
                          className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all duration-200 hover:bg-white/[0.04] hover:text-white"
                          style={{ color: "var(--site-header-text)" }}
                        >
                          <Settings className="h-4 w-4" style={{ color: "var(--brand-accent, #E30613)" }} />
                          Painel Admin
                        </Link>
                      </li>
                    )}
                    {partnerId && (
                      <li>
                        <Link
                          href="/parceiro/dashboard"
                          onClick={() => setDrawerOpen(false)}
                          className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium transition-all duration-200 hover:bg-white/[0.04] hover:text-white"
                          style={{ color: "var(--site-header-text)" }}
                        >
                          <Building2 className="h-4 w-4" style={{ color: "var(--brand-primary, #C9A84C)" }} />
                          Painel Parceiro
                        </Link>
                      </li>
                    )}
                  </ul>
                  <div className="mt-6">
                    <button
                      onClick={handleSignOut}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-sm font-medium text-white/70 transition-all hover:bg-white/[0.04] hover:text-white"
                    >
                      <LogOut className="h-4 w-4" style={{ color: "var(--brand-accent, #E30613)" }} />
                      Sair
                    </button>
                  </div>
                </>
              ) : (
                <div className="mt-6 border-t border-white/[0.06] pt-6">
                  <Link
                    href="/login"
                    onClick={() => setDrawerOpen(false)}
                    className="btn-premium-red flex w-full items-center justify-center gap-2"
                  >
                    <User className="h-4 w-4" />
                    Entrar / Cadastrar
                  </Link>
                </div>
              )}
            </nav>
           </div>
        </>
      )}
    </>
  );
}

function SearchOverlay({ query, setQuery, onClose }: { query: string; setQuery: (v: string) => void; onClose: () => void }) {
  const { services } = useServices({ activeOnly: true });
  const textColor = "var(--site-header-text)";
  const mutedColor = "var(--site-text-muted)";

  const results = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    return services.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description?.toLowerCase().includes(q) ||
        s.category?.toLowerCase().includes(q)
    );
  }, [query, services]);

  return (
    <>
      <div
        className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm transition-opacity"
        onClick={onClose}
      />
      <div className="fixed left-0 right-0 top-0 z-[90] max-h-[85vh] overflow-y-auto p-4">
        <div
          className="mx-auto max-w-2xl rounded-2xl border border-white/[0.08] shadow-2xl"
          style={{
            backgroundColor: "rgba(var(--site-header-bg-rgb,26,26,26),0.97)",
            backdropFilter: "blur(24px) saturate(150%)",
          }}
        >
          <div className="p-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: mutedColor }} />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar serviços, produtos..."
                className="w-full rounded-xl border border-white/10 bg-white/[0.03] py-2.5 pl-10 pr-10 text-sm outline-none focus:border-[accent]/50"
                style={{ color: textColor }}
              />
              <button
                type="button"
                onClick={onClose}
                className="absolute right-3 top-1/2 -translate-y-1/2"
                style={{ color: mutedColor }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {!query.trim() && (
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="text-[10px]" style={{ color: mutedColor }}>Sugestões:</span>
                {["Máquina de Lavar", "Geladeira", "Air Fryer", "Ar Condicionado"].map((s) => (
                  <button
                    key={s}
                    onClick={() => setQuery(s)}
                    className="rounded-full border border-white/[0.06] px-2.5 py-1 text-[10px] text-white/50 transition-colors hover:bg-white/[0.04] hover:text-white/80"
                    style={{ color: mutedColor }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          {query.trim() && results.length > 0 && (
            <div className="border-t border-white/[0.06] p-4">
              <div className="mb-3 text-[10px]" style={{ color: mutedColor }}>
                {results.length} resultado(s)
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {results.slice(0, 6).map((service) => {
                  const seoUrl = serviceUrl(service.category || "", service.name, undefined, service.service_id || String(service.id));
                  return (
                    <Link
                      key={service.id}
                      href={seoUrl}
                      onClick={onClose}
                      className="flex items-center gap-3 rounded-xl p-3 text-left transition-all hover:bg-white/[0.04]"
                    >
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg" style={{ backgroundColor: "color-mix(in srgb, var(--site-icon-color, #E30613) 10%, transparent)" }}>
                        <Wrench className="h-5 w-5" style={{ color: "var(--site-icon-color, #E30613)" }} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium" style={{ color: textColor }}>{service.name}</div>
                        <div className="truncate text-[10px]" style={{ color: mutedColor }}>{service.category}</div>
                      </div>
                    </Link>
                  );
                })}
              </div>
              {results.length > 6 && (
                <Link
                  href={buildSearchUrl(window.location.origin, query)}
                  onClick={onClose}
                  className="mt-3 block text-center text-xs text-ar-red hover:underline"
                >
                  Ver todos os {results.length} resultados
                </Link>
              )}
            </div>
          )}

          {query.trim() && results.length === 0 && (
            <div className="border-t border-white/[0.06] p-6 text-center">
              <Search className="mx-auto h-8 w-8" style={{ color: "#444" }} />
              <p className="mt-2 text-sm" style={{ color: "#888888" }}>
                Nenhum resultado para &quot;{query}&quot;
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

