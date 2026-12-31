import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { getPartnerId, ok, serverError } from "@/lib/partner-api-helpers";
import { getEffectivePartnerPlan } from "@/lib/partner-plan";

export const dynamic = "force-dynamic";

/**
 * GET /api/partner/plans
 * Catálogo de planos + plano efetivo do parceiro.
 *
 * Fonte única: partner_subscriptions (status='active') -> partner_plans.
 * Sem assinatura ativa => plano Básico.
 */
export async function GET(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const { data: plans, error: plansError } = await admin
      .from("partner_plans")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    if (plansError) throw plansError;

    const effective = await getEffectivePartnerPlan(admin, partnerId!);

    return ok({
      plans: plans ?? [],
      subscription: effective.subscription,
      current_plan: effective.plan,
      is_promo_active: effective.isPromoActive,
      effective_price: effective.effectivePrice,
      platformFeePct: effective.platformFeePct,
      limits: effective.limits,
    });
  } catch (err) {
    return serverError("Não foi possível buscar os planos", err);
  }
}
