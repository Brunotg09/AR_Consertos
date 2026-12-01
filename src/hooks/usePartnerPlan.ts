"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "./useAuth";

export interface PartnerPlanInfo {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  price_monthly: number;
  promo_price: number | null;
  promo_months: number;
  max_active_fichas: number;
  max_afiliados_per_ficha: number;
  allows_photos: boolean;
  allows_advanced_reports: boolean;
  allows_goals_economy: boolean;
  ai_daily_limit: number;
  sort_order: number;
}

export interface PartnerSubscriptionInfo {
  id: string;
  partner_id: string;
  plan_id: string;
  status: string;
  mp_preapproval_id: string | null;
  promo_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancelled_at: string | null;
  created_at: string;
}

interface PlansResponse {
  plans: PartnerPlanInfo[];
  subscription: PartnerSubscriptionInfo | null;
  current_plan: PartnerPlanInfo;
  is_promo_active: boolean;
  effective_price: number;
  platformFeePct?: number;
  limits: {
    maxActiveFichas: number;
    maxAfiliadosPerFicha: number;
    allowsPhotos: boolean;
    allowsAdvancedReports: boolean;
    allowsGoalsEconomy: boolean;
    aiDailyLimit: number;
  };
}

const BASICO: PartnerPlanInfo = {
  id: "basico",
  slug: "basico",
  name: "Básico",
  description: "Plano gratuito",
  price_monthly: 0,
  promo_price: null,
  promo_months: 0,
  max_active_fichas: 2,
  max_afiliados_per_ficha: 1,
  allows_photos: false,
  allows_advanced_reports: false,
  allows_goals_economy: false,
  ai_daily_limit: 50,
  sort_order: 0,
};

/**
 * Cache compartilhado em memoria.
 *
 * Antes: cada pagina do portal parceiro montava o seu proprio usePartnerPlan()
 * e disparava um fetch separado para /api/partner/plans (varias chamadas por
 * navegacao). Agora todas as instancias compartilham a mesma promise.
 *
 * TTL de 5 min: com 30s o banner + pagina + componentes refaziam o fetch a
 * cada navegacao ("toda hora chamando o plano"). Ate la, subscribe/cancel
 * limpam o cache na hora via invalidatePartnerPlanCache().
 */
const CACHE_TTL_MS = 5 * 60_000;

type PlansPayload = PlansResponse;

let cache: { data: PlansPayload; at: number } | null = null;
let inflight: Promise<PlansPayload> | null = null;

async function fetchPlans(): Promise<PlansPayload> {
  // Reaproveita dado recente
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.data;
  }

  // Deduplica requisicoes simultaneas
  if (inflight) return inflight;

  inflight = (async () => {
    const res = await fetch("/api/partner/plans", { cache: "no-store" });
    if (!res.ok) throw new Error("Falha ao carregar plano");
    const data = (await res.json()) as PlansPayload;
    cache = { data, at: Date.now() };
    return data;
  })().finally(() => {
    inflight = null;
  });

  return inflight;
}

/** Limpa o cache (usado apos subscribe/cancel) */
export function invalidatePartnerPlanCache() {
  cache = null;
}

/**
 * Plano efetivo do parceiro (partner_subscriptions -> partner_plans).
 * Sem assinatura ativa => Básico.
 */
export function usePartnerPlan() {
  const { user } = useAuth();
  const [data, setData] = useState<PlansResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!user) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setData(await fetchPlans());
    } catch {
      // fallback silencioso para o Básico
      setData({
        plans: [],
        subscription: null,
        current_plan: BASICO,
        is_promo_active: false,
        effective_price: 0,
        limits: {
          maxActiveFichas: 2,
          maxAfiliadosPerFicha: 1,
          allowsPhotos: false,
          allowsAdvancedReports: false,
          allowsGoalsEconomy: false,
          aiDailyLimit: 50,
        },
      });
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const plan = data?.current_plan ?? BASICO;
  const limits = data?.limits ?? {
    maxActiveFichas: plan.max_active_fichas,
    maxAfiliadosPerFicha: plan.max_afiliados_per_ficha,
    allowsPhotos: plan.allows_photos,
    allowsAdvancedReports: plan.allows_advanced_reports,
    allowsGoalsEconomy: plan.allows_goals_economy,
    aiDailyLimit: plan.ai_daily_limit,
  };

  const isPremium = plan.slug === "premium";
  const isCortesia = plan.slug === "cortesia";
  const platformFeePct = isPremium || isCortesia ? 4.49 : 10.0;

  return {
    plan,
    plans: data?.plans ?? [],
    subscription: data?.subscription ?? null,
    limits,
    isPromoActive: data?.is_promo_active ?? false,
    effectivePrice: data?.effective_price ?? plan.price_monthly,
    isBasico: plan.slug === "basico",
    isPremium,
    isCortesia,
    platformFeePct,
    allowsPhotos: limits.allowsPhotos,
    allowsAdvancedReports: limits.allowsAdvancedReports,
    allowsGoalsEconomy: limits.allowsGoalsEconomy,
    loading,
    refresh,
  };
}
