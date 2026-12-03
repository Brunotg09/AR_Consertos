"use client";

import { useState, useEffect, useCallback } from "react";
import { useParams } from "next/navigation";

// Force dynamic rendering (uses PrivateLayout which uses usePathname)
export const dynamic = "force-dynamic";

import Link from "next/link";
import {
  ArrowLeft,
  Mail,
  Phone,
  MapPin,
  Star,
  Loader2,
  Wallet,
  CheckCircle2,
  Clock,
  UserCircle2,
  CreditCard,
  Crown,
  Shield,
  AlertCircle,
  RotateCcw,
  Eye,
  FileText,
} from "lucide-react";
import { supabase, withTimeout } from "@/lib/supabase";
import { formatBRL, SO_STATUS_LABELS, PAYMENT_STATUS_LABELS, maskCPFDisplay } from "@/lib/partner-utils";
import { renderPlanValue } from "@/lib/owner-plan-view";
import { cn as cnUtil } from "@/lib/utils";
import { downloadServiceOrderOS } from "@/lib/serviceOrderOSClient";
import { toast } from "sonner";

interface Partner {
  id: string;
  full_name: string;
  cpf: string;
  email: string;
  phone: string;
  photo_url: string;
  categories: string[];
  bio: string | null;
  experience_years: number | null;
  address_street: string | null;
  address_number: string | null;
  address_neighborhood: string | null;
  address_city: string | null;
  address_state: string | null;
  average_rating: number | null;
  total_ratings: number;
  active: boolean;
  created_at: string;
}

interface ServiceOrderRow {
  id: string;
  category: string | null;
  client_name: string;
  address: string;
  status: string;
  total: number | null;
  commission_percentage: number | null;
  partner_value: number | null;
  completed_at: string | null;
  rating: number | null;
  review: string | null;
  payment_status: string | null;
}

interface Plan {
  id: string;
  slug: string;
  name: string;
  description: string;
  price_monthly: number;
  promo_price: number | null;
  promo_months: number | null;
  max_active_fichas: number;
  max_afiliados_per_ficha: number;
  allows_photos: boolean;
  allows_advanced_reports: boolean;
  allows_goals_economy: boolean;
  ai_daily_limit: number;
  sort_order: number;
}

interface Subscription {
  id: string;
  plan_id: string;
  status: string;
  mp_preapproval_id: string | null;
  promo_ends_at: string | null;
  expires_at: string | null;
  started_at: string;
  cancelled_at: string | null;
  promo_applied: boolean;
  mp_payment_count: number;
  partner_plans: Plan;
}

const TABS = ["dashboard", "servicos", "avaliacoes", "plano"] as const;
type Tab = (typeof TABS)[number];

export default function ParceiroDetalheAdmin() {
  const params = useParams();
  const partnerId = params?.id as string;

  const [partner, setPartner] = useState<Partner | null>(null);
  const [services, setServices] = useState<ServiceOrderRow[]>([]);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [generatingOS, setGeneratingOS] = useState<string | null>(null);
  const [assigningPlan, setAssigningPlan] = useState<string | null>(null);
  const [isOwner, setIsOwner] = useState(false);

  const fetchData = useCallback(async () => {
    if (!partnerId) return;
    setLoading(true);
    const [partnerRes, servicesRes, subRes, plansRes, ownerRes] = await Promise.all([
      withTimeout(
        () => supabase.from("partners").select("*").eq("id", partnerId).maybeSingle<Partner>(),
        5000,
        null
      ),
      withTimeout(
        () =>
          supabase
            .from("service_orders")
            .select(
              "id, category, client_name, address, status, total, commission_percentage, partner_value, completed_at, rating, review, payment_status"
            )
            .eq("accepted_by", partnerId)
            .order("updated_at", { ascending: false })
            .limit(200),
        5000,
        null
      ),
      withTimeout(
        () =>
          supabase
            .from("partner_subscriptions")
            .select(
              `
              *,
              partner_plans!plan_id ( * )
            `
            )
            .eq("partner_id", partnerId)
            .eq("status", "active")
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle(),
        5000,
        null
      ),
      withTimeout(
        () =>
          supabase
            .from("partner_plans")
            .select("*")
            .eq("is_active", true)
            .order("sort_order", { ascending: true }),
        5000,
        null
      ),
      withTimeout(
        () => supabase.rpc("is_owner"),
        5000,
        { data: false, error: null }
      ),
    ]);
    setIsOwner(ownerRes?.data === true);
    setPartner(partnerRes?.data || null);
    setServices(servicesRes?.data || []);
    setSubscription(subRes?.data as Subscription | null);
    setPlans(plansRes?.data as Plan[] || []);
    setLoading(false);
  }, [partnerId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  /** Gera (baixa) a OS do serviço — mesmo PDF que o parceiro gera. */
  const handleGenerateOS = async (serviceOrderId: string) => {
    setGeneratingOS(serviceOrderId);
    const { ok, error } = await downloadServiceOrderOS(serviceOrderId);
    setGeneratingOS(null);
    if (!ok) toast.error(error || "Não foi possível gerar a OS");
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-[#C9A84C]" />
      </div>
    );
  }

  if (!partner) {
    return (
      <div className="py-20 text-center text-white/60">
        Parceiro não encontrado.{" "}
        <Link href="/private/parceiros" className="text-[#C9A84C] underline">
          Voltar
        </Link>
      </div>
    );
  }

  const completed = services.filter((s) => s.status === "completed");
  const active = services.filter((s) => ["accepted", "in_progress"].includes(s.status));
  const totalEarnings = completed.reduce((sum, s) => sum + (s.partner_value || 0), 0);
  const rated = completed.filter((s) => s.rating != null);

  return (
    <div className="space-y-6">
      <Link
        href="/private/parceiros"
        className="inline-flex items-center gap-2 text-sm text-white/50 hover:text-white"
      >
        <ArrowLeft className="h-4 w-4" /> Voltar
      </Link>

      {/* Cabeçalho */}
      <div className="flex flex-wrap items-center gap-5 rounded-2xl border border-white/10 bg-white/[0.02] p-6">
        {partner.photo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={partner.photo_url} alt={partner.full_name} className="h-20 w-20 rounded-full object-cover" />
        ) : (
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white/5">
            <UserCircle2 className="h-10 w-10 text-white/30" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="font-bebas text-3xl tracking-wide text-white">{partner.full_name.toUpperCase()}</h1>
            <span
              className={cnUtil(
                "rounded-full px-2 py-0.5 text-[10px] font-medium",
                partner.active ? "bg-green-500/10 text-green-400" : "bg-red-500/10 text-red-400"
              )}
            >
              {partner.active ? "Ativo" : "Inativo"}
            </span>
          </div>
          <p className="text-xs text-white/40">CPF: {maskCPFDisplay(partner.cpf)}</p>
          <div className="mt-2 flex flex-wrap gap-4 text-xs text-white/50">
            <span className="flex items-center gap-1">
              <Mail className="h-3 w-3" /> {partner.email}
            </span>
            <span className="flex items-center gap-1">
              <Phone className="h-3 w-3" /> {partner.phone}
            </span>
            {(partner.address_city || partner.address_state) && (
              <span className="flex items-center gap-1">
                <MapPin className="h-3 w-3" /> {partner.address_city}/{partner.address_state}
              </span>
            )}
          </div>
          <p className="mt-2 text-xs text-[#C9A84C]">{partner.categories.join(", ")}</p>
          {partner.average_rating != null && (
            <p className="mt-1 flex items-center gap-1 text-xs text-[#C9A84C]">
              <Star className="h-3 w-3 fill-current" /> {partner.average_rating} ({partner.total_ratings} avaliações)
            </p>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-white/10 pb-3">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cnUtil(
              "rounded-xl px-4 py-2 text-sm font-medium capitalize transition-colors",
              tab === t ? "bg-[#E30613] text-white" : "text-white/50 hover:bg-white/[0.04]"
            )}
          >
            {t === "dashboard" ? "Dashboard" : t === "servicos" ? "Serviços" : t === "avaliacoes" ? "Avaliações" : "Plano"}
          </button>
        ))}
      </div>

      {tab === "dashboard" && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Kpi label="Concluídos" value={String(completed.length)} icon={<CheckCircle2 className="h-5 w-5" />} />
          <Kpi label="Ativos" value={String(active.length)} icon={<Clock className="h-5 w-5" />} />
          <Kpi label="Ganhos" value={formatBRL(totalEarnings)} icon={<Wallet className="h-5 w-5" />} />
          <Kpi
            label="Avaliação"
            value={partner.average_rating != null ? `${partner.average_rating}/5` : "—"}
            icon={<Star className="h-5 w-5" />}
          />
        </div>
      )}

      {tab === "servicos" && (
        <div className="overflow-x-auto rounded-2xl border border-white/10">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/10 text-left text-xs uppercase tracking-wider text-white/40">
                <th className="p-4">Serviço</th>
                <th className="p-4">Cliente</th>
                <th className="p-4">Status</th>
                <th className="p-4">Total</th>
                <th className="p-4">Ganho</th>
                <th className="p-4">Pagamento</th>
                <th className="p-4">Ações</th>
              </tr>
            </thead>
            <tbody>
              {services.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-white/40">
                    Nenhum serviço registrado.
                  </td>
                </tr>
              ) : (
                services.map((s) => (
                  <tr key={s.id} className="border-b border-white/5 text-white/70">
                    <td className="p-4">{s.category || "Serviço"}</td>
                    <td className="p-4">{s.client_name}</td>
                    <td className="p-4">
                      <span
                        className={cnUtil(
                          "rounded-full px-2 py-1 text-xs",
                          s.status === "completed"
                            ? "bg-green-500/10 text-green-400"
                            : s.status === "in_progress"
                              ? "bg-blue-500/10 text-blue-400"
                              : "bg-yellow-500/10 text-yellow-400"
                        )}
                      >
                        {SO_STATUS_LABELS[s.status] || s.status}
                      </span>
                    </td>
                    <td className="p-4">{formatBRL(s.total)}</td>
                    <td className="p-4 text-[#C9A84C]">{formatBRL(s.partner_value)}</td>
                    <td className="p-4 text-xs">
                      {PAYMENT_STATUS_LABELS[s.payment_status || "pending"] || s.payment_status}
                    </td>
                    <td className="p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/private/parceiros/${partnerId}/os/${s.id}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-white/70 transition-colors hover:border-[#C9A84C]/40 hover:text-[#C9A84C]"
                        >
                          <Eye className="h-3.5 w-3.5" /> Abrir
                        </Link>
                        {s.status !== "offered" && (
                          <button
                            onClick={() => handleGenerateOS(s.id)}
                            disabled={generatingOS === s.id}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#8B5CF6]/20 px-2.5 py-1.5 text-xs font-medium text-[#8B5CF6] transition-colors hover:bg-[#8B5CF6]/30 disabled:opacity-50"
                          >
                            {generatingOS === s.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FileText className="h-3.5 w-3.5" />
                            )}
                            Gerar OS
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "avaliacoes" && (
        <div className="space-y-3">
          {rated.length === 0 ? (
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] py-12 text-center text-white/40">
              Nenhuma avaliação recebida.
            </div>
          ) : (
            rated.map((s) => (
              <div key={s.id} className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-medium text-white">{s.category || "Serviço"}</p>
                  <span className="text-[#C9A84C]">
                    {"⭐".repeat(s.rating || 0)}
                    {"☆".repeat(5 - (s.rating || 0))} ({s.rating}/5)
                  </span>
                </div>
                {s.review && <p className="text-sm text-white/60">&ldquo;{s.review}&rdquo;</p>}
              </div>
            ))
          )}
        </div>
      )}

      {tab === "plano" && (
        <PlanoTab
          subscription={subscription}
          plans={plans}
          assigningPlan={assigningPlan}
          setAssigningPlan={setAssigningPlan}
          partnerId={partnerId}
          isOwner={isOwner}
        />
      )}
    </div>
  );
}

function PlanoTab({
  subscription,
  plans,
  assigningPlan,
  setAssigningPlan,
  partnerId,
  isOwner,
}: {
  subscription: Subscription | null;
  plans: Plan[];
  assigningPlan: string | null;
  setAssigningPlan: (slug: string | null) => void;
  partnerId: string;
  isOwner: boolean;
}) {
  const currentPlan = subscription?.partner_plans;
  const isPromoActive = subscription?.promo_applied && subscription?.promo_ends_at && new Date(subscription.promo_ends_at) > new Date();

  const handleAssign = async (planSlug: string) => {
    setAssigningPlan(planSlug);
    try {
      const res = await fetch(`/api/admin/partners/${partnerId}/plan`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_slug: planSlug }),
      });
      if (!res.ok) throw new Error("Falha ao atribuir plano");
      // Recarrega a página para atualizar dados
      window.location.reload();
    } catch {
      alert("Não foi possível atribuir o plano");
    } finally {
      setAssigningPlan(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Assinatura Atual */}
      <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
        <h3 className="font-bebas text-lg tracking-wide text-white mb-4 flex items-center gap-2">
          <CreditCard className="h-5 w-5 text-[#C9A84C]" />
          Assinatura Atual
        </h3>
        {subscription ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4">
              <p className="text-xs text-white/40">Plano</p>
              <p className="font-bebas text-2xl text-white">{currentPlan?.name}</p>
              {isPromoActive && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-xs font-medium text-amber-400">
                  <Crown className="h-3 w-3" />
                  Promoção ativa
                </span>
              )}
              {subscription.status === "grace_period" && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-red-500/15 border border-red-500/30 px-2 py-0.5 text-xs font-medium text-red-400">
                  <AlertCircle className="h-3 w-3" />
                  Período de graça
                </span>
              )}
            </div>
            <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4">
              <p className="text-xs text-white/40">Valor Mensal</p>
              <p className="font-bebas text-2xl text-white">
                {renderPlanValue(
                  isOwner,
                  (isPromoActive && currentPlan?.promo_price
                    ? currentPlan.promo_price
                    : currentPlan?.price_monthly) ?? 0
                )}
              </p>
              {isPromoActive && subscription.promo_ends_at && (
                <p className="mt-1 text-xs text-white/40">
                  Promoção até {new Date(subscription.promo_ends_at).toLocaleDateString("pt-BR")}
                </p>
              )}
              {subscription.mp_payment_count > 0 && (
                <p className="mt-1 text-xs text-white/40">
                  Pagamentos: {subscription.mp_payment_count}
                </p>
              )}
            </div>
            <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4">
              <p className="text-xs text-white/40">Status</p>
              <p className="font-medium text-white capitalize">{subscription.status}</p>
              {subscription.cancelled_at && (
                <p className="mt-1 text-xs text-white/40">
                  Cancelada em {new Date(subscription.cancelled_at).toLocaleDateString("pt-BR")}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
            <p className="text-white/60">Nenhuma assinatura ativa. Parceiro está no plano Básico (gratuito).</p>
          </div>
        )}
      </div>

      {/* Planos Disponíveis */}
      <div>
        <h3 className="font-bebas text-lg tracking-wide text-white mb-4">Atribuir Novo Plano</h3>
        <div className="grid gap-4 md:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent = subscription?.partner_plans.id === plan.id;
            const isCortesia = plan.slug === "cortesia";

            return (
              <div
                key={plan.id}
                className={`relative rounded-2xl border p-5 transition-all ${
                  isCurrent
                    ? "border-[#C9A84C] bg-[#C9A84C]/5"
                    : "border-white/5 bg-white/[0.02] hover:border-white/10"
                }`}
              >
                {isCurrent && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#C9A84C] px-3 py-0.5 text-xs font-bold text-black">
                      <CheckCircle2 className="h-3 w-3" />
                      Ativo
                    </span>
                  </div>
                )}

                <h4 className="font-bebas text-lg tracking-wide text-white mb-1">{plan.name}</h4>
                <p className="text-sm text-white/50 mb-3">{plan.description}</p>

                <div className="space-y-2 text-sm text-white/60 mb-4">
                  <div className="flex items-baseline gap-2">
                    <span className="font-bebas text-2xl text-white">
                      {renderPlanValue(isOwner, plan.price_monthly)}
                    </span>
                    {plan.promo_price && plan.promo_months && (
                      <span className="text-sm text-amber-400">
                        Promo: {renderPlanValue(isOwner, plan.promo_price)}/mês x {plan.promo_months}
                      </span>
                    )}
                  </div>
                  {isOwner && plan.price_monthly > 0 && <p className="text-xs text-white/40">/mês</p>}
                </div>

                <div className="space-y-1 text-sm text-white/60 mb-4">
                  <div className="flex items-center gap-2">
                    {plan.max_active_fichas === -1 ? (
                      <>
                        <Shield className="h-4 w-4 text-emerald-400" />
                        <span>Fichas: Ilimitadas</span>
                      </>
                    ) : (
                      <>
                        <Shield className="h-4 w-4 text-emerald-400" />
                        <span>Fichas: {plan.max_active_fichas}</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {plan.max_afiliados_per_ficha === -1 ? (
                      <>
                        <Crown className="h-4 w-4 text-amber-400" />
                        <span>Afiliados: Ilimitados</span>
                      </>
                    ) : (
                      <>
                        <Crown className="h-4 w-4 text-amber-400" />
                        <span>Afiliados: {plan.max_afiliados_per_ficha}</span>
                      </>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {plan.allows_photos ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        <span>Fotos/Garantia</span>
                      </>
                    ) : (
                      <span className="text-white/30">Sem fotos/garantia</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {plan.allows_advanced_reports ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        <span>Relatórios avançados</span>
                      </>
                    ) : (
                      <span className="text-white/30">Sem relatórios avançados</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {plan.allows_goals_economy ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        <span>Metas & Economia</span>
                      </>
                    ) : (
                      <span className="text-white/30">Sem metas/economia</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>IA: {plan.ai_daily_limit === -1 ? "Ilimitada" : `${plan.ai_daily_limit}/dia`}</span>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-white/5">
                  {isCurrent ? (
                    <button className="w-full py-2.5 rounded-xl bg-white/[0.05] text-white/50 cursor-not-allowed">
                      Plano Ativo
                    </button>
                  ) : isCortesia ? (
                    <button
                      onClick={() => handleAssign(plan.slug)}
                      disabled={assigningPlan === plan.slug}
                      className="w-full py-2.5 rounded-xl bg-purple-500/20 border border-purple-500/30 text-purple-400 font-medium hover:bg-purple-500/30 disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                      {assigningPlan === plan.slug ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Atribuindo...
                        </>
                      ) : (
                        <>
                          <Crown className="h-4 w-4" />
                          Atribuir Cortesia
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      onClick={() => handleAssign(plan.slug)}
                      disabled={assigningPlan === plan.slug}
                      className="w-full py-2.5 rounded-xl bg-[#C9A84C] text-black font-medium hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                      {assigningPlan === plan.slug ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Atribuindo...
                        </>
                      ) : (
                        <>
                          <CreditCard className="h-4 w-4" />
                          Atribuir {plan.name}
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-5">
      <div className="mb-2 flex items-center gap-2 text-[#C9A84C]">
        {icon}
        <span className="text-xs uppercase tracking-wider text-white/50">{label}</span>
      </div>
      <p className="font-bebas text-3xl text-white">{value}</p>
    </div>
  );
}
