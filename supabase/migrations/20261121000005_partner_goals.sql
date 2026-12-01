/*
 * Metas & Economia do Parceiro
 * - Meta mensal de receita (R$)
 * - Economia: % ou valor fixo por OS concluída
 * - Auto-aplicar ao concluir OS
 * - Log de economias realizadas
 */

CREATE TABLE IF NOT EXISTS public.partner_goals (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id            uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  month                 date NOT NULL, -- primeiro dia do mês (ex: 2026-11-01)
  revenue_target        numeric(12,2) NOT NULL DEFAULT 0, -- meta de faturamento do mês
  savings_mode          text NOT NULL DEFAULT 'percentage'
                        CHECK (savings_mode IN ('percentage', 'fixed')),
  savings_value         numeric(10,2) NOT NULL DEFAULT 0, -- % (0-100) ou valor fixo (R$)
  auto_savings          boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (partner_id, month)
);

CREATE INDEX IF NOT EXISTS idx_partner_goals_partner_month
  ON public.partner_goals(partner_id, month DESC);

ALTER TABLE public.partner_goals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "partner_own_goals" ON public.partner_goals;
CREATE POLICY "partner_own_goals" ON public.partner_goals
  FOR ALL
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  )
  WITH CHECK (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "admin_all_partner_goals" ON public.partner_goals;
CREATE POLICY "admin_all_partner_goals" ON public.partner_goals
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ============================================================
-- Log de economias realizadas (auditoria)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.partner_savings_log (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id            uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  goal_id               uuid REFERENCES public.partner_goals(id) ON DELETE SET NULL,
  service_order_id      uuid REFERENCES public.service_orders(id) ON DELETE SET NULL,
  partner_value         numeric(10,2) NOT NULL, -- valor líquido da OS
  savings_applied       numeric(10,2) NOT NULL, -- valor efetivamente economizado
  savings_mode          text NOT NULL,          -- 'percentage' | 'fixed'
  savings_value         numeric(10,2) NOT NULL, -- % ou R$ aplicado
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_savings_log_partner
  ON public.partner_savings_log(partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_savings_log_goal
  ON public.partner_savings_log(goal_id);
CREATE INDEX IF NOT EXISTS idx_partner_savings_log_so
  ON public.partner_savings_log(service_order_id);

ALTER TABLE public.partner_savings_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "partner_own_savings_log" ON public.partner_savings_log;
CREATE POLICY "partner_own_savings_log" ON public.partner_savings_log
  FOR SELECT
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "admin_all_savings_log" ON public.partner_savings_log;
CREATE POLICY "admin_all_savings_log" ON public.partner_savings_log
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ============================================================
-- Trigger: auto-economia ao concluir OS
-- (roda no context de service_orders -> completed)
-- ============================================================
CREATE OR REPLACE FUNCTION public.apply_partner_savings_on_complete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_goal       public.partner_goals%ROWTYPE;
  v_savings    numeric(10,2);
  v_month      date;
BEGIN
  -- Só roda quando OS passa PARA completed
  IF TG_OP <> 'UPDATE' OR NEW.status <> 'completed' OR OLD.status = 'completed' THEN
    RETURN NEW;
  END IF;

  -- Só OS de campo com accepted_by (parceiro que executou)
  IF NEW.accepted_by IS NULL THEN
    RETURN NEW;
  END IF;

  -- Mês da conclusão (primeiro dia)
  v_month := date_trunc('month', NEW.completed_at)::date;

  -- Busca meta ativa do parceiro para este mês
  SELECT * INTO v_goal
    FROM public.partner_goals
   WHERE partner_id = NEW.accepted_by
     AND month = v_month
     AND auto_savings = true
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW; -- sem meta ou auto_savings desligado
  END IF;

  -- Calcula economia
  IF v_goal.savings_mode = 'percentage' THEN
    v_savings := ROUND(NEW.partner_value * v_goal.savings_value / 100, 2);
  ELSE
    v_savings := LEAST(v_goal.savings_value, NEW.partner_value);
  END IF;

  IF v_savings <= 0 THEN
    RETURN NEW;
  END IF;

  -- Insere log
  INSERT INTO public.partner_savings_log
    (partner_id, goal_id, service_order_id, partner_value,
     savings_applied, savings_mode, savings_value)
  VALUES
    (NEW.accepted_by, v_goal.id, NEW.id, NEW.partner_value,
     v_savings, v_goal.savings_mode, v_goal.savings_value);

  RETURN NEW;
END;
$$;

-- O trigger será anexado na migration de service_orders (separada) ou aqui se já existir
-- DROP TRIGGER IF EXISTS trg_partner_savings ON public.service_orders;
-- CREATE TRIGGER trg_partner_savings
--   AFTER UPDATE ON public.service_orders
--   FOR EACH ROW EXECUTE FUNCTION public.apply_partner_savings_on_complete();

-- Nota: service_orders já existe em migration anterior.
-- O attach do trigger deve ser feito APÓS ambas existirem.
-- Se service_orders já existe no banco, execute separadamente:
-- CREATE TRIGGER trg_partner_savings AFTER UPDATE ON public.service_orders
--   FOR EACH ROW EXECUTE FUNCTION public.apply_partner_savings_on_complete();