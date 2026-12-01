/*
 * Quota de IA do Parceiro (expandida com limites por plano)
 * Tabela já criada na Fase 0 — esta migration adiciona/ajusta se necessário
 */

-- A tabela partner_ai_usage já foi criada na Fase 0 (20261122000002)
-- Aqui só garantimos que existe e adicionamos view helper

-- View: uso de IA do mês atual
CREATE OR REPLACE VIEW public.v_partner_ai_usage_current AS
SELECT
  u.partner_id,
  p.full_name AS partner_name,
  u.usage_date,
  u.gemini_calls,
  COALESCE(pl.ai_daily_limit, 5) AS daily_limit,
  CASE
    WHEN COALESCE(pl.ai_daily_limit, 5) < 0 THEN -1
    ELSE GREATEST(COALESCE(pl.ai_daily_limit, 5) - u.gemini_calls, 0)
  END AS remaining_today
FROM public.partner_ai_usage u
JOIN public.partners p ON p.id = u.partner_id
LEFT JOIN public.partner_subscriptions s
  ON s.partner_id = u.partner_id AND s.status = 'active'
LEFT JOIN public.partner_plans pl ON pl.id = s.plan_id
WHERE u.usage_date = (now() AT TIME ZONE 'America/Sao_Paulo')::date;

GRANT SELECT ON public.v_partner_ai_usage_current TO authenticated;

-- RPC helper: retorna limite do plano do parceiro autenticado
CREATE OR REPLACE FUNCTION public.get_my_ai_limit()
RETURNS TABLE (daily_limit integer, is_unlimited boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_limit integer;
BEGIN
  SELECT COALESCE(pl.ai_daily_limit, 5) INTO v_limit
    FROM public.partners p
    LEFT JOIN public.partner_subscriptions s
      ON s.partner_id = p.id AND s.status = 'active'
    LEFT JOIN public.partner_plans pl ON pl.id = s.plan_id
   WHERE p.user_id = auth.uid()
     AND p.active = true
   LIMIT 1;

  IF v_limit IS NULL THEN
    v_limit := 5; -- fallback Básico
  END IF;

  RETURN QUERY SELECT v_limit, v_limit < 0;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_ai_limit() TO authenticated;