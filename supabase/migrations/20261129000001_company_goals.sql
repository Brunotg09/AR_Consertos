-- ============================================================================
-- METAS & ECONOMIA DA EMPRESA (ADMIN) + LISTA DE COMPRAS/MELHORIAS
-- ============================================================================
-- Escopo: EMPRESA (admin). Não reaproveita `partner_goals`, que é escopado
-- por parceiro (partner_id NOT NULL + FK + RLS por user_id).
-- ============================================================================

-- 1) Metas da empresa (1 linha por mês)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.company_goals (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  month            date NOT NULL UNIQUE,              -- primeiro dia do mês (ex: 2026-11-01)
  revenue_target   numeric(12,2) NOT NULL DEFAULT 0,   -- meta de receita PRÓPRIA do mês (R$)
  margin_target    numeric(5,2)  NOT NULL DEFAULT 0,   -- margem % desejada (0-100)
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_goals_month
  ON public.company_goals(month DESC);

-- 2) Lista de compras / melhorias que a empresa precisa fazer
--    goal_id NULL = item no backlog (ainda sem mês definido)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.company_investments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id          uuid REFERENCES public.company_goals(id) ON DELETE SET NULL,
  title            text NOT NULL,
  estimated_value  numeric(12,2) NOT NULL DEFAULT 0,   -- valor estimado (R$)
  paid_value       numeric(12,2) NOT NULL DEFAULT 0,   -- valor realmente pago (R$)
  status           text NOT NULL DEFAULT 'planned'
                   CHECK (status IN ('planned', 'purchased', 'cancelled')),
  notes            text,
  purchased_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_investments_goal
  ON public.company_investments(goal_id);

CREATE INDEX IF NOT EXISTS idx_company_investments_status
  ON public.company_investments(status);

-- 3) RLS — somente admins
-- ============================================================================
ALTER TABLE public.company_goals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_company_goals" ON public.company_goals;
CREATE POLICY "admin_all_company_goals"
  ON public.company_goals
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

ALTER TABLE public.company_investments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_company_investments" ON public.company_investments;
CREATE POLICY "admin_all_company_investments"
  ON public.company_investments
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4) Trigger de updated_at
-- ============================================================================
CREATE OR REPLACE FUNCTION public.touch_company_goals_timestamp()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS company_goals_updated_at ON public.company_goals;
CREATE TRIGGER company_goals_updated_at
  BEFORE UPDATE ON public.company_goals
  FOR EACH ROW EXECUTE FUNCTION public.touch_company_goals_timestamp();

DROP TRIGGER IF EXISTS company_investments_updated_at ON public.company_investments;
CREATE TRIGGER company_investments_updated_at
  BEFORE UPDATE ON public.company_investments
  FOR EACH ROW EXECUTE FUNCTION public.touch_company_goals_timestamp();

-- 5) Helper: mês no formato YYYY-MM -> date do primeiro dia
-- ============================================================================
CREATE OR REPLACE FUNCTION public.company_goal_month(input text)
RETURNS date
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_month date;
BEGIN
  IF input IS NULL OR input !~ '^\d{4}-\d{2}$' THEN
    RETURN date_trunc('month', CURRENT_DATE)::date;
  END IF;

  BEGIN
    v_month := to_date(input, 'YYYY-MM')::date;
  EXCEPTION WHEN others THEN
    RETURN date_trunc('month', CURRENT_DATE)::date;
  END;

  RETURN date_trunc('month', v_month)::date;
END;
$$;

-- 6) View de apoio: progresso das metas da empresa
--    (recalcula a margem no SQL para conferência / auditoria)
-- ============================================================================
CREATE OR REPLACE VIEW public.company_goals_progress AS
WITH own_revenue AS (
  SELECT
    date_trunc('month', o.created_at)::date AS month,
    SUM(oi.price * oi.quantity) AS receita_propria
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE oi.partner_id IS NULL
    AND oi.service_order_id IS NULL
    AND o.status <> 'cancelado'
  GROUP BY 1
),
partner_revenue AS (
  SELECT
    date_trunc('month', completed_at)::date AS month,
    SUM(total)          AS faturamento_bruto_parceiros,
    SUM(partner_value)  AS repasse_parceiros,
    SUM(commission_value) AS comissao_recebida
  FROM public.service_orders
  WHERE status = 'completed'
    AND completed_at IS NOT NULL
    AND partner_id IS NOT NULL
  GROUP BY 1
),
investments AS (
  SELECT
    g.month,
    COALESCE(SUM(CASE WHEN i.status <> 'cancelled' THEN i.estimated_value END), 0) AS orcado,
    COALESCE(SUM(CASE WHEN i.status = 'purchased' THEN i.paid_value END), 0)       AS gasto
  FROM public.company_goals g
  LEFT JOIN public.company_investments i ON i.goal_id = g.id
  GROUP BY g.month
)
SELECT
  g.id,
  g.month,
  g.revenue_target,
  g.margin_target,
  COALESCE(o.receita_propria, 0) AS receita_propria,
  COALESCE(p.faturamento_bruto_parceiros, 0) AS faturamento_bruto_parceiros,
  COALESCE(p.repasse_parceiros, 0) AS repasse_parceiros,
  COALESCE(p.comissao_recebida, 0) AS comissao_recebida,
  COALESCE(i.orcado, 0) AS investimento_orcado,
  COALESCE(i.gasto, 0)  AS investimento_gasto,
  (COALESCE(o.receita_propria, 0) + COALESCE(p.faturamento_bruto_parceiros, 0)) AS faturamento_bruto,
  (COALESCE(o.receita_propria, 0) + COALESCE(p.comissao_recebida, 0)) AS base_meta,
  (COALESCE(o.receita_propria, 0) + COALESCE(p.comissao_recebida, 0)) AS margem_retida,
  CASE
    WHEN (COALESCE(o.receita_propria, 0) + COALESCE(p.faturamento_bruto_parceiros, 0)) > 0
    THEN ROUND(
      ((COALESCE(o.receita_propria, 0) + COALESCE(p.comissao_recebida, 0))::numeric
       / (COALESCE(o.receita_propria, 0) + COALESCE(p.faturamento_bruto_parceiros, 0))::numeric) * 100,
      2
    )
    ELSE 0
  END AS margem_percent,
  CASE
    WHEN g.revenue_target > 0
    THEN ROUND(LEAST(100, (COALESCE(o.receita_propria, 0) / g.revenue_target) * 100), 2)
    ELSE 0
  END AS progresso_meta_percent
FROM public.company_goals g
LEFT JOIN own_revenue o ON o.month = g.month
LEFT JOIN partner_revenue p ON p.month = g.month
LEFT JOIN investments i ON i.month = g.month;
