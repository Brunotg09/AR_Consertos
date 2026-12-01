"use client";

import { formatBRL } from "@/lib/partner-utils";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CheckCircle2, CreditCard, Crown, Loader2, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { usePartnerPlan, invalidatePartnerPlanCache } from "@/hooks/usePartnerPlan";
import { toast } from "sonner";

export default function PlanosPage() {
  // Hook compartilhado: uma unica requisicao por sessao (cache em memoria + dedupe)
  const {
    plans,
    subscription,
    plan: currentPlan,
    isPromoActive,
    loading,
    refresh: refreshPlans,
  } = usePartnerPlan();
  const [subscribing, setSubscribing] = useState<string | null>(null);

  const fetchData = async () => {
    await refreshPlans();
  };

  useEffect(() => {
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshPlans]);

  const handleSubscribe = async (planSlug: string) => {
    setSubscribing(planSlug);
    try {
      const res = await fetch("/api/partner/plans/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_slug: planSlug }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Falha ao iniciar assinatura");
      invalidatePartnerPlanCache();
      if (data.init_point) {
        window.location.href = data.init_point;
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível iniciar a assinatura");
    } finally {
      setSubscribing(null);
    }
  };

  const handleCancel = async () => {
    if (!confirm("Cancelar sua assinatura Premium? Você voltará para o plano Básico.")) return;
    try {
      const res = await fetch("/api/partner/plans/cancel", { method: "POST" });
      if (!res.ok) throw new Error("Falha ao cancelar");
      toast.success("Assinatura cancelada. Você voltou para o plano Básico.");
      invalidatePartnerPlanCache();
      fetchData();
    } catch {
      toast.error("Não foi possível cancelar a assinatura");
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div>
        <h1 className="font-bebas text-3xl tracking-wide text-white">Planos e Assinatura</h1>
        <p className="mt-1 text-sm text-white/40">Escolha o plano ideal para o seu negócio</p>
      </div>

      {/* Assinatura Atual */}
      <div className="rounded-2xl border border-white/5 bg-white/[0.02] p-5">
        <h2 className="font-bebas text-xl tracking-wide text-white mb-4">Sua Assinatura Atual</h2>
        {subscription ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4">
              <p className="text-xs text-white/40">Plano</p>
              <p className="font-bebas text-2xl text-white">{currentPlan?.name ?? "Básico"}</p>
              {isPromoActive && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-xs font-medium text-amber-400">
                  <Crown className="h-3 w-3" />
                  Promoção ativa ({formatBRL(currentPlan?.promo_price ?? 0)}/mês)
                </span>
              )}
            </div>
            <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4">
              <p className="text-xs text-white/40">Valor Mensal</p>
              <p className="font-bebas text-2xl text-white">
                {isPromoActive
                  ? formatBRL(currentPlan?.promo_price ?? 0)
                  : formatBRL(currentPlan?.price_monthly ?? 0)}
              </p>
              {subscription.promo_ends_at && (
                <p className="mt-1 text-xs text-white/40">
                  Promoção até {format(new Date(subscription.promo_ends_at), "dd/MM/yyyy", { locale: ptBR })}
                </p>
              )}
            </div>
            <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4">
              <p className="text-xs text-white/40">Status</p>
              <p className="font-medium text-white capitalize">{subscription.status}</p>
              {subscription.cancelled_at && (
                <p className="mt-1 text-xs text-white/40">
                  Cancelada em {format(new Date(subscription.cancelled_at), "dd/MM/yyyy", { locale: ptBR })}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-white/5 bg-white/[0.03] p-4 text-center">
            <p className="text-white/60">Nenhuma assinatura ativa. Você está no plano Básico (gratuito).</p>
          </div>
        )}

        {subscription && currentPlan?.slug === "premium" && (
          <button
            onClick={handleCancel}
            className="mt-4 w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl border border-[#E30613]/30 bg-[#E30613]/10 px-5 py-2.5 text-sm font-medium text-[#E30613] hover:bg-[#E30613]/20 transition-colors"
          >
            <Lock className="h-4 w-4" />
            Cancelar Assinatura Premium
          </button>
        )}
      </div>

      {/* Catálogo de Planos */}
      <h2 className="font-bebas text-xl tracking-wide text-white">Planos Disponíveis</h2>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <svg className="animate-spin h-8 w-8 text-[#C9A84C]" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-3">
          {plans.filter((p) => p.slug !== "cortesia").map((plan) => {
            const isCurrent = (currentPlan?.id ?? null) === plan.id || (!subscription && plan.slug === "basico");
            const isPromo = plan.slug === "premium" && plan.promo_price && plan.promo_months;
            const promoEnds = subscription?.promo_ends_at && new Date(subscription.promo_ends_at) > new Date();

            return (
              <div
                key={plan.id}
                className={`relative rounded-2xl border p-6 transition-all ${
                  isCurrent
                    ? "border-[#C9A84C] bg-[#C9A84C]/5 shadow-[#C9A84C]/10"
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

                <h3 className="font-bebas text-xl tracking-wide text-white mb-1">{plan.name}</h3>
                <p className="text-sm text-white/50 mb-4">{plan.description}</p>

                <div className="space-y-3 mb-5">
                  <div className="flex items-baseline gap-2">
                    <span className="font-bebas text-3xl text-white">
                      {plan.price_monthly === 0 ? "Grátis" : formatBRL(plan.price_monthly)}
                    </span>
                    {isPromo && promoEnds && (
                      <span className="text-sm text-amber-400 line-through">{formatBRL(plan.price_monthly)}</span>
                    )}
                    {isPromo && !promoEnds && plan.promo_price && (
                      <span className="text-sm text-amber-400">
                        1º mês grátis + {plan.promo_months} meses por {formatBRL(plan.promo_price)}/mês
                      </span>
                    )}
                  </div>
                  {plan.price_monthly > 0 && (
                    <p className="text-xs text-white/40">/mês</p>
                  )}
                </div>

                <div className="space-y-2 text-sm text-white/60">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>Fichas ativas: {plan.max_active_fichas === -1 ? "Ilimitadas" : plan.max_active_fichas}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <span>Afiliados por ficha: {plan.max_afiliados_per_ficha === -1 ? "Ilimitados" : plan.max_afiliados_per_ficha}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {plan.allows_photos ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Lock className="h-4 w-4 text-white/30" />
                    )}
                    <span>Fotos na OS / Garantia PDF</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {plan.allows_advanced_reports ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Lock className="h-4 w-4 text-white/30" />
                    )}
                    <span>Relatórios avançados</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {plan.allows_goals_economy ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Lock className="h-4 w-4 text-white/30" />
                    )}
                    <span>Metas & Economia</span>
                  </div>
                  
                </div>

                <div className="mt-6 pt-4 border-t border-white/5">
                  {isCurrent ? (
                    <button className="w-full py-2.5 rounded-xl bg-white/[0.05] text-white/50 cursor-not-allowed flex items-center justify-center gap-2">
                      <CheckCircle2 className="h-4 w-4" />
                      Plano Ativo
                    </button>
                  ) : plan.slug === "premium" ? (
                    <button
                      onClick={() => handleSubscribe(plan.slug)}
                      disabled={subscribing === plan.slug}
                      className="w-full py-2.5 rounded-xl bg-[#C9A84C] text-black font-medium hover:opacity-90 disabled:opacity-50 transition-opacity flex flex-col items-center justify-center gap-1"
                    >
                      {subscribing === plan.slug ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Redirecionando...
                        </>
                      ) : (
                        <>
                          <div className="flex items-center justify-center gap-2">
                            <Crown className="h-4 w-4" />
                            <span>Ativar 1 mês grátis</span>
                          </div>
                          {plan.promo_price && plan.promo_months && (
                            <span className="text-xs text-black/60">
                              + {plan.promo_months} meses por {formatBRL(plan.promo_price)}/mês
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  ) : (
                    <button
                      onClick={() => handleSubscribe(plan.slug)}
                      disabled={subscribing === plan.slug}
                      className="w-full py-2.5 rounded-xl bg-[#C9A84C] text-black font-medium hover:opacity-90 disabled:opacity-50 transition-opacity flex items-center justify-center gap-2"
                    >
                      {subscribing === plan.slug ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Redirecionando...
                        </>
                      ) : (
                        <>
                          <CreditCard className="h-4 w-4" />
                          Assinar {plan.name}
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}