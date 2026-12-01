/*
 * Catálogo de Planos do Parceiro
 * seed: Básico (grátis), Premium (R$ 49,99 c/ promo 5m), Cortesia VIP (grátis ilimitado)
 */

CREATE TABLE IF NOT EXISTS public.partner_plans (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                text UNIQUE NOT NULL,
  name                text NOT NULL,
  description         text,
  price_monthly       numeric(10,2) NOT NULL DEFAULT 0,
  promo_price         numeric(10,2),
  promo_months        integer NOT NULL DEFAULT 0,
  max_active_fichas   integer NOT NULL,
  max_afiliados_per_ficha integer NOT NULL,
  allows_photos       boolean NOT NULL DEFAULT false,
  allows_advanced_reports boolean NOT NULL DEFAULT false,
  allows_goals_economy boolean NOT NULL DEFAULT false,
  ai_daily_limit      integer NOT NULL DEFAULT 5,
  is_active           boolean NOT NULL DEFAULT true,
  sort_order          integer NOT NULL DEFAULT 0,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_plans_active ON public.partner_plans(is_active);

ALTER TABLE public.partner_plans ENABLE ROW LEVEL SECURITY;

-- Parceiro vê apenas planos ativos
DROP POLICY IF EXISTS "partner_plans_select_active" ON public.partner_plans;
CREATE POLICY "partner_plans_select_active" ON public.partner_plans
  FOR SELECT USING (is_active = true);

-- Admin gerencia tudo
DROP POLICY IF EXISTS "admin_all_partner_plans" ON public.partner_plans;
CREATE POLICY "admin_all_partner_plans" ON public.partner_plans
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Seed inicial
INSERT INTO public.partner_plans (slug, name, description, price_monthly, promo_price, promo_months,
  max_active_fichas, max_afiliados_per_ficha, allows_photos, allows_advanced_reports,
  allows_goals_economy, ai_daily_limit, sort_order) VALUES
('basico', 'Básico',
  'Plano gratuito para começar. 2 fichas ativas, 2 afiliados por ficha, IA limitada.',
  0, NULL, 0, 2, 2, false, false, false, 50, 1),
('premium', 'Premium',
  'Plano completo para parceiros ativos. Fichas e afiliados ilimitados, fotos na OS, relatórios avançados, metas e economia, IA ilimitada.',
  49.99, 34.99, 5, -1, -1, true, true, true, -1, 2),
('cortesia', 'Cortesia VIP',
  'Plano cortesia atribuído pela administração. Todos os recursos liberados permanentemente.',
  0, NULL, 0, -1, -1, true, true, true, -1, 3)
ON CONFLICT (slug) DO NOTHING;