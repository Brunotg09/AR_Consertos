"use client";

import { PartnerPlanBanner } from "@/components/partner/PartnerPlanBanner";
import { useAuth } from "@/hooks/useAuth";
import { usePartnerNotifications, type PartnerNotification } from "@/hooks/usePartnerNotifications";
import { usePartnerOffers } from "@/hooks/usePartnerOffers";
import { usePartner } from "@/hooks/usePartners";
import { formatBRL } from "@/lib/partner-utils";
import { supabase, withTimeout } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import {
  Bell,
  ChevronRight,
  Crown,
  FileText,
  Home,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  MessageCircle,
  Search,
  Settings,
  Star,
  Users,
  Wallet,
  Wrench,
  X
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

// Force dynamic rendering for partner pages (uses usePathname, useRouter, auth)
export const dynamic = "force-dynamic";

const portalNav = [
  { href: "/parceiro/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/parceiro/chat", label: "Chat", icon: MessageCircle },
  { href: "/parceiro/ofertas", label: "Ofertas", icon: Bell },
  { href: "/parceiro/servicos", label: "Serviços", icon: Wrench },
  { href: "/parceiro/clientes", label: "Clientes", icon: Users },
  { href: "/parceiro/garantia", label: "Garantia", icon: FileText },
  { href: "/parceiro/faturamento", label: "Faturamento", icon: Wallet },
  { href: "/parceiro/planos", label: "Planos", icon: Crown },
  { href: "/parceiro/configuracoes", label: "Configurações", icon: Settings },
];

/**
 * Rota do portal relacionada ao tipo da notificação — usada ao clicar no item.
 */
function notificationHref(n: Pick<PartnerNotification, "type" | "service_order_id">): string {
  switch (n.type) {
    // Ofertas do modo corrida → aba/página de ofertas
    case "service_offer":
    case "offer_expired":
      return "/parceiro/ofertas";
    // Serviços (aceite, atualizações de status/agendamento) → detalhe da OS
    case "offer_accepted":
    case "service_update":
      return n.service_order_id ? `/parceiro/servicos/${n.service_order_id}` : "/parceiro/servicos";
    // Chat com admin / limites de IA
    case "chat_admin_waiting":
    case "chat_admin_joined":
    case "chat_admin_closed":
    case "ai_limit_warning":
    case "ai_limit_exceeded":
      return "/parceiro/chat";
    // Fichas
    case "ficha_created":
    case "ficha_scheduled":
    case "ficha_completed":
      return "/parceiro/servicos";
    // Pagamentos e faturamento
    case "payment_received":
    case "payment_registered":
      return "/parceiro/faturamento";
    // Planos / assinaturas
    case "payment_overdue":
    case "plan_upgraded":
    case "plan_downgraded":
    case "plan_expired":
    case "promo_ending":
      return "/parceiro/planos";
    // Metas, avaliações e demais
    case "rating_received":
    case "goal_reached":
    case "savings_milestone":
      return "/parceiro/dashboard";
    default:
      return "/parceiro/dashboard";
  }
}

export default function ParceiroLayout({ children }: { children: React.ReactNode }) {
  const { user, loading: authLoading, signOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifModalOpen, setNotifModalOpen] = useState(false);
  const [notifTab, setNotifTab] = useState<"notificacoes" | "ofertas">("notificacoes");
  const { partner } = usePartner();
  const { notifications, markAsRead, loading: notifLoading, refresh: refreshNotifications } = usePartnerNotifications();
  const { offers, loading: offersLoading, acceptOffer, refresh: refreshOffers } = usePartnerOffers();

  // Notificações do tipo "service_offer" pertencem à aba Ofertas — ficam fora
  // da lista de notificações para não aparecerem no lugar errado.
  const visibleNotifications = notifications.filter((n) => n.type !== "service_offer");
  const notifUnreadCount = visibleNotifications.filter((n) => !n.is_read).length;

  // Clique na notificação → marca como lida e navega para a página relacionada
  const handleNotificationClick = (n: PartnerNotification) => {
    markAsRead(n.id);
    setNotifModalOpen(false);
    router.push(notificationHref(n));
  };

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setAuthorized(false);
      return;
    }

    const checkAccess = async () => {
      try {
        const { data: partnerData } = await withTimeout(
          () => supabase.from("partners").select("id, active").eq("user_id", user.id).maybeSingle(),
          5000,
          { data: null, error: null }
        );

        if (partnerData && partnerData.active !== false) {
          setAuthorized(true);
          return;
        }

        // NOTA: `profiles.partner_id` NÃO é mais usado para autorizar.
        // O campo era autoatribuível (UPDATE no próprio perfil) e dava
        // acesso ao painel do parceiro — espelha a RPC is_partner().
        const { data: roleData } = await withTimeout(
          () => supabase.from("user_roles").select("role, partner_id").eq("user_id", user.id).maybeSingle(),
          5000,
          { data: null, error: null }
        );

        if (roleData?.partner_id || roleData?.role === "admin") {
          setAuthorized(true);
          return;
        }

        setAuthorized(false);
      } catch {
        setAuthorized(false);
      }
    };

    checkAccess();
  }, [user, authLoading]);

  useEffect(() => {
    if (authorized && window.location.pathname === "/parceiro") {
      router.replace("/parceiro/dashboard");
    }
  }, [authorized, router]);

  // Ao chegar uma nova notificação de oferta, atualiza a lista de ofertas
  // (mantém a aba Ofertas e os badges sincronizados em tempo real)
  const seenOfferNotifRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (notifLoading) return;
    const offerNotifIds = notifications
      .filter((n) => n.type === "service_offer")
      .map((n) => n.id);
    if (seenOfferNotifRef.current === null) {
      // Primeira carga: usa como base, sem disparar refresh extra
      seenOfferNotifRef.current = new Set(offerNotifIds);
      return;
    }
    const hasNew = offerNotifIds.some((id) => !seenOfferNotifRef.current!.has(id));
    offerNotifIds.forEach((id) => seenOfferNotifRef.current!.add(id));
    if (hasNew) refreshOffers();
  }, [notifications, notifLoading, refreshOffers]);

  // Após aceitar uma oferta (evento disparado pelo usePartnerOffers),
  // sincroniza os badges e listas do layout — senão o contador continua
  // mostrando a oferta que já saiu.
  useEffect(() => {
    const handler = () => {
      refreshOffers();
      refreshNotifications();
    };
    window.addEventListener("partner-offers-changed", handler);
    return () => window.removeEventListener("partner-offers-changed", handler);
  }, [refreshOffers, refreshNotifications]);

  if (authLoading || authorized === null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0a0a0a]">
        <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4" style={{ backgroundColor: "#0a0a0a" }}>
        <div className="text-center">
          <div
            className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full"
            style={{ backgroundColor: "rgba(201,168,76,0.1)" }}
          >
            <span className="font-bebas text-4xl" style={{ color: "#C9A84C" }}>
              404
            </span>
          </div>
          <h1 className="font-bebas text-4xl tracking-wide text-white sm:text-5xl">
            PÁGINA NÃO ENCONTRADA
          </h1>
          <p className="mt-3 max-w-md text-sm" style={{ color: "#888888" }}>
            O endereço que você procura não existe ou foi movido para outro local.
          </p>
          <div className="mt-8 flex justify-center gap-4">
            <Link href="/" className="btn-premium-red flex items-center gap-2">
              <Home className="h-4 w-4" />
              Página inicial
            </Link>
            <Link
              href="/servicos"
              className="flex items-center gap-2 rounded-xl border border-white/10 px-5 py-3 text-sm font-medium text-white/70 transition-all hover:bg-white/[0.04]"
            >
              <Search className="h-4 w-4" />
              Ver serviços
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const currentPage = portalNav.find(
    (n) => pathname === n.href || pathname.startsWith(n.href + "/")
  );

  return (
    <div className="min-h-screen bg-[#0a0a0a]">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-72 bg-[#0a0a0a] border-r border-white/10 flex flex-col transition-transform duration-300 ease-in-out",
          sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        {/* Profile */}
        <div className="flex flex-col items-center gap-4 p-6 border-b border-white/10 flex-shrink-0">
          <Link href="/parceiro/dashboard">
            {partner?.photo_url ? (
              <img
                src={partner.photo_url}
                alt={partner.full_name}
                className="h-20 w-20 rounded-full object-cover ring-2 ring-[#C9A84C]/50"
              />
            ) : (
              <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#C9A84C]/10 font-bebas text-3xl text-[#C9A84C] ring-2 ring-[#C9A84C]/50">
                {partner?.full_name?.charAt(0).toUpperCase() || "P"}
              </div>
            )}
          </Link>
          <div className="w-full text-center">
            <Link href="/parceiro/dashboard" className="block">
              <h3 className="font-bebas text-xl tracking-wide text-white truncate">
                {partner?.full_name || "Parceiro"}
              </h3>
            </Link>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              {partner?.categories?.map((cat: string, i: number) => (
                <span
                  key={i}
                  className="rounded-full bg-[#C9A84C]/10 px-2 py-0.5 text-[10px] font-medium text-[#C9A84C]"
                >
                  {cat}
                </span>
              ))}
            </div>
            {partner?.average_rating != null && (
              <div className="mt-2 flex items-center justify-center gap-1">
                <Star className="h-3.5 w-3.5 text-[#C9A84C]" />
                <span className="text-xs font-medium text-white/80">
                  {Number(partner.average_rating).toFixed(1)}
                </span>
                <span className="text-[10px] text-white/40">({partner.total_ratings || 0})</span>
              </div>
            )}
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 p-4 space-y-1 overflow-y-auto" role="navigation" aria-label="Menu do parceiro">
          {portalNav.map((item) => {
            const isActive = pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium transition-all",
                  isActive
                    ? "bg-[#C9A84C]/10 text-[#C9A84C]"
                    : "text-white/60 hover:bg-white/[0.04] hover:text-white"
                )}
                onClick={() => setSidebarOpen(false)}
              >
                <item.icon className={cn("h-5 w-5 shrink-0", isActive && "text-[#C9A84C]")} />
                <span className="truncate">{item.label}</span>
                {item.href === "/parceiro/ofertas" && offers.length > 0 && (
                  <span className="ml-auto flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#E30613] px-1.5 text-[10px] font-bold text-white">
                    {offers.length > 9 ? "9+" : offers.length}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* Logout */}
        <div className="p-4 border-t border-white/10 flex-shrink-0">
          <button
            onClick={() => signOut()}
            className="w-full flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-white/60 hover:bg-white/[0.04] hover:text-white transition-all"
          >
            <LogOut className="h-5 w-5" />
            Sair
          </button>
        </div>
      </aside>

      {/* Content column */}
      <div className="lg:ml-72 min-h-screen flex flex-col pt-16">
        {/* Portal topbar (fixed) */}
        <header className="fixed top-0 right-0 left-0 lg:left-72 z-30 h-16 border-b border-white/10 bg-[#0a0a0a]/90 backdrop-blur-md">
          <div className="flex items-center justify-between px-4 lg:px-8 py-3">
            {/* Left: mobile menu + breadcrumb */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => setSidebarOpen(true)}
                className="lg:hidden rounded-lg bg-white/[0.04] p-2 text-white/70 hover:bg-white/[0.08]"
                aria-label="Abrir menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <Link href="/parceiro/dashboard" className="hidden lg:flex items-center gap-2 text-white/50 hover:text-white transition-colors">
                <Home className="h-4 w-4" />
                <span className="text-sm">Parceiro</span>
              </Link>
              {currentPage && (
                <>
                  <ChevronRight className="hidden lg:block h-4 w-4 text-white/30" />
                  <span className="truncate text-sm font-medium text-white">{currentPage.label}</span>
                </>
              )}
            </div>

            {/* Right: notifications + site link */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => setNotifModalOpen(true)}
                className="relative rounded-lg p-2 text-white/70 hover:bg-white/[0.08] transition-colors"
                aria-label="Notificações"
              >
                <Bell className="h-5 w-5" />
                {(notifUnreadCount > 0 || offers.length > 0) && (
                  <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#E30613] px-1 text-[10px] font-bold text-white">
                    {((notifUnreadCount || 0) + (offers.length || 0)) > 9 ? "9+" : (notifUnreadCount || 0) + (offers.length || 0)}
                  </span>
                )}
              </button>
              <Link
                href="/"
                className="hidden sm:flex items-center gap-2 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-white/60 hover:bg-white/[0.04] hover:text-white transition-all"
              >
                <Search className="h-3.5 w-3.5" />
                Ver site
              </Link>
            </div>
          </div>
        </header>

        {/* Main content - only this scrolls */}
        <main className="flex-1 px-4 lg:px-8 py-6 space-y-6">
          {pathname !== "/parceiro/planos" && <PartnerPlanBanner />}
          {children}
        </main>
      </div>

      {/* Notification Modal */}
      {notifModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setNotifModalOpen(false)}
        >
          <div
            className="flex h-[600px] max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0f0f0f] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header (fixo) */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.06] p-4">
              <div>
                <h3 className="font-bebas text-base font-bold text-white">
                  {notifTab === "notificacoes" ? "Notificações" : "Ofertas"}
                </h3>
                <p className="mt-0.5 text-xs text-white/40">
                  {notifTab === "notificacoes"
                    ? `${notifUnreadCount} não lida${notifUnreadCount !== 1 ? "s" : ""} de ${visibleNotifications.length}`
                    : `${offers.length} oferta${offers.length !== 1 ? "s" : ""} disponível${offers.length !== 1 ? "eis" : ""}`}
                </p>
              </div>
              <button
                onClick={() => setNotifModalOpen(false)}
                className="rounded-lg p-1.5 text-white/50 transition-colors hover:bg-white/[0.06] hover:text-white"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tabs (fixas) */}
            <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-white/[0.06] p-3">
              {([
                { key: "notificacoes" as const, label: "Notificações", count: notifUnreadCount },
                { key: "ofertas" as const, label: "Ofertas", count: offers.length },
              ] as const).map((t) => (
                <button
                  key={t.key}
                  onClick={() => setNotifTab(t.key)}
                  className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                    notifTab === t.key
                      ? "bg-[#C9A84C]/20 text-[#C9A84C]"
                      : "bg-white/[0.03] text-white/50 hover:bg-white/[0.06] hover:text-white/80"
                  }`}
                >
                  {t.label}
                  {t.count > 0 && (
                    <span className="ml-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#C9A84C] px-1 text-[9px] font-bold text-white">
                      {t.count > 9 ? "9+" : t.count}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* Content (única área com scroll) */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {notifTab === "notificacoes" ? (
                notifLoading ? (
                  <div className="flex justify-center py-8">
                    <Loader2 className="h-5 w-5 animate-spin text-white/40" />
                  </div>
                ) : visibleNotifications.length === 0 ? (
                  <p className="py-8 text-center text-sm text-white/40">Nenhuma notificação.</p>
                ) : (
                  <ul className="space-y-1">
                    {visibleNotifications.map((n) => (
                      <li key={n.id}>
                        <button
                          onClick={() => handleNotificationClick(n)}
                          className={`w-full rounded-xl px-3 py-3 text-left transition-colors ${
                            n.is_read
                              ? "text-white/60 hover:bg-white/[0.04]"
                              : "bg-[#C9A84C]/10 text-white"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-medium">{n.title}</span>
                            {!n.is_read && (
                              <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E30613] px-1 text-[9px] font-bold text-white">
                                Novo
                              </span>
                            )}
                          </div>
                          <p className="mt-1 truncate text-xs text-white/40">
                            {n.message}
                          </p>
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <span className="text-[10px] text-white/30">
                              {new Date(n.created_at).toLocaleString("pt-BR")}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-white/30" aria-hidden="true" />
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                offersLoading ? (
                  <div className="flex justify-center py-8">
                    <Loader2 className="h-5 w-5 animate-spin text-[#C9A84C]" />
                  </div>
                ) : offers.length === 0 ? (
                  <p className="py-8 text-center text-sm text-white/40">Nenhuma oferta disponível.</p>
                ) : (
                  <ul className="space-y-1">
                    {offers.map((o) => (
                      <li key={o.id}>
                        <button
                          onClick={() => {
                            setNotifModalOpen(false);
                            router.push("/parceiro/ofertas");
                          }}
                          className="w-full rounded-xl px-3 py-3 text-left transition-colors hover:bg-white/[0.04]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-sm font-medium">{o.client_name}</span>
                            <span className="flex h-5 min-w-[16px] items-center justify-center rounded-full bg-[#C9A84C] px-1.5 text-[10px] font-bold text-white">
                              {o.commission_percentage}%
                            </span>
                          </div>
                          <p className="mt-1 truncate text-xs text-white/40">
                            {o.category} · {o.scheduled_date ? new Date(o.scheduled_date).toLocaleString("pt-BR") : "Sem data"}
                          </p>
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <p className="text-sm text-[#C9A84C] font-medium">
                              {formatBRL(o.total || 0)}
                            </p>
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-white/30" aria-hidden="true" />
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mobile FAB */}
      {!sidebarOpen && (
        <button
          onClick={() => setSidebarOpen(true)}
          className="lg:hidden fixed bottom-6 right-6 z-40 rounded-full bg-[#E30613] p-3 shadow-lg transition-transform hover:scale-105"
          aria-label="Abrir menu"
        >
          <Menu className="h-6 w-6 text-white" />
        </button>
      )}
    </div>
  );
}