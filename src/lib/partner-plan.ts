import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Fonte única do plano do parceiro:
 *   partner_subscriptions (status = 'active') -> partner_plans
 *
 * Se não houver assinatura ativa, vale o plano "Básico".
 */

export interface PartnerPlan {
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

export interface PartnerSubscription {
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

export interface EffectivePartnerPlan {
  plan: PartnerPlan;
  subscription: PartnerSubscription | null;
  isPremium: boolean;
  isCortesia: boolean;
  isPromoActive: boolean;
  effectivePrice: number;
  platformFeePct: number;
  limits: {
    maxActiveFichas: number;
    maxAfiliadosPerFicha: number;
    allowsPhotos: boolean;
    allowsAdvancedReports: boolean;
    allowsGoalsEconomy: boolean;
    aiDailyLimit: number;
  };
}

/**
 * Comissão da plataforma AR Consertos para intermediação de pagamentos
 * em serviços próprios do parceiro (quando cobrados via PIX / Cartão na plataforma).
 * - Plano Básico: 10.0%
 * - Plano Premium / Cortesia: 4.49%
 */
export function getPartnerPlatformFeePct(planSlug?: string | null): number {
  if (planSlug === "premium" || planSlug === "cortesia") {
    return 4.49;
  }
  return 10.0;
}

const BASICO_FALLBACK: PartnerPlan = {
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

export async function getEffectivePartnerPlan(
  admin: SupabaseClient,
  partnerId: string
): Promise<EffectivePartnerPlan> {
  // Assinatura ativa mais recente com o plano (join many-to-one retorna objeto)
  const { data: subscription } = await admin
    .from("partner_subscriptions")
    .select(
      "id, partner_id, plan_id, status, mp_preapproval_id, promo_ends_at, current_period_start, current_period_end, cancelled_at, created_at, partner_plans!plan_id (*)"
    )
    .eq("partner_id", partnerId)
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const joined = subscription?.partner_plans as
    | PartnerPlan
    | PartnerPlan[]
    | null
    | undefined;
  // A depender da versão do supabase-js / tipos gerados, o join many-to-one
  // pode vir como objeto ou como array de 1 elemento.
  let plan: PartnerPlan | null = Array.isArray(joined)
    ? (joined[0] ?? null)
    : (joined ?? null);

  if (!plan) {
    const { data: basico } = await admin
      .from("partner_plans")
      .select("*")
      .eq("slug", "basico")
      .maybeSingle();
    plan = (basico as PartnerPlan | null) ?? BASICO_FALLBACK;
  }

  const sub = (subscription as PartnerSubscription | null) ?? null;
  const isPromoActive = !!sub?.promo_ends_at && new Date(sub.promo_ends_at) > new Date();

  return {
    plan,
    subscription: sub,
    isPremium: plan.slug === "premium",
    isCortesia: plan.slug === "cortesia",
    isPromoActive,
    effectivePrice: isPromoActive
      ? (plan.promo_price ?? plan.price_monthly)
      : plan.price_monthly,
    platformFeePct: getPartnerPlatformFeePct(plan.slug),
    limits: {
      maxActiveFichas: plan.max_active_fichas,
      maxAfiliadosPerFicha: plan.max_afiliados_per_ficha,
      allowsPhotos: plan.allows_photos,
      allowsAdvancedReports: plan.allows_advanced_reports,
      allowsGoalsEconomy: plan.allows_goals_economy,
      aiDailyLimit: plan.ai_daily_limit,
    },
  };
}
