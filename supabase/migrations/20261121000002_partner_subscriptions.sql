/*
 * Assinaturas do Parceiro (vínculo com partner_plans + Mercado Pago)
 */

CREATE TABLE IF NOT EXISTS public.partner_subscriptions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id              uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  plan_id                 uuid NOT NULL REFERENCES public.partner_plans(id),
  mp_preapproval_id       text UNIQUE,
  mp_preapproval_plan_id  text,
  status                  text NOT NULL
                          CHECK (status IN ('pending', 'active', 'paused', 'cancelled', 'expired')),
  current_period_start    timestamptz,
  current_period_end      timestamptz,
  promo_ends_at           timestamptz,
  cancelled_at            timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_subscriptions_partner
  ON public.partner_subscriptions(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_subscriptions_status
  ON public.partner_subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_partner_subscriptions_mp_preapproval
  ON public.partner_subscriptions(mp_preapproval_id);

ALTER TABLE public.partner_subscriptions ENABLE ROW LEVEL SECURITY;

-- Parceiro vê apenas a própria assinatura
DROP POLICY IF EXISTS "partner_own_subscription" ON public.partner_subscriptions;
CREATE POLICY "partner_own_subscription" ON public.partner_subscriptions
  FOR SELECT
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Admin gerencia tudo
DROP POLICY IF EXISTS "admin_all_partner_subscriptions" ON public.partner_subscriptions;
CREATE POLICY "admin_all_partner_subscriptions" ON public.partner_subscriptions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Trigger: updated_at
CREATE OR REPLACE FUNCTION public.touch_partner_subscription()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_partner_subscription_update ON public.partner_subscriptions;
CREATE TRIGGER on_partner_subscription_update
  BEFORE UPDATE ON public.partner_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.touch_partner_subscription();