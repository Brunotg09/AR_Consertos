"use client";

import { CookieBanner } from "@/components/CookieBanner";
import { Footer } from "@/components/Footer";
import { Header } from "@/components/Header";
import { SeasonalBanner } from "@/components/SeasonalBanner";
import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";
import { useScrollToTop } from "@/hooks/useScrollToTop";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

const InstallBanner = dynamic(
  () => import("@/components/InstallBanner").then((mod) => mod.InstallBanner),
  { ssr: false }
);

const UpdateBanner = dynamic(
  () => import("@/components/UpdateBanner").then((mod) => mod.UpdateBanner),
  { ssr: false }
);

const FloatingWidgetProvider = dynamic(
  () => import("@/components/FloatingWidget").then((mod) => mod.FloatingWidgetProvider),
  { ssr: false }
);

export function ConditionalLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { activeTheme, settings } = useSeasonalTheme();
  const isPrivate = pathname.startsWith("/private");
  const isParceiro = pathname.startsWith("/parceiro");

  // Toda troca de rota deve abrir a página no topo.
  useScrollToTop();

  if (isPrivate || isParceiro) {
    return <>{children}</>;
  }

  const primary = settings?.primary_color || "#C9A84C";
  const themeClass =
    activeTheme === "black_friday"
      ? "theme-black-friday"
      : activeTheme === "christmas"
      ? "theme-christmas"
      : activeTheme === "custom"
      ? "theme-custom"
      : "theme-default";

  const layoutStyle: React.CSSProperties = {
    backgroundColor: settings?.background_color || "var(--site-bg)",
    color: settings?.text_primary || "var(--site-text-primary)",
  };

  // Verifica se o banner promocional está ativo
  const showBanner = settings?.banner_enabled && !!settings?.banner_text;

  return (
    <div className={`site-public min-h-screen flex flex-col transition-colors duration-300 ${themeClass}`} style={layoutStyle}>
      <FloatingWidgetProvider>
        <UpdateBanner />
        <Header />
        {/* Banner promocional do topo - quando ativo, empurra o conteúdo para baixo */}
        <SeasonalBanner />
        <main className="flex-1 w-full overflow-x-hidden" style={{ paddingTop: "calc(var(--header-height, 110px) + var(--banner-height, 0px))" }}>
          {children}
        </main>

        <Footer />
        <InstallBanner />
        <CookieBanner />
      </FloatingWidgetProvider>
    </div>
  );
}
