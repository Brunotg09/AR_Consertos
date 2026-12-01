-- ============================================================================
-- AR CONSERTOS — 3 migrations pendentes (ordem cronológica)
-- Cole ESTE arquivo inteiro no SQL Editor do Supabase → Run.
-- (Idempotente: seguro para rodar mais de uma vez.)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- MIGRATION 1/3: 20261011000001_add_order_status_validation.sql
-- Trava no SERVIDOR as transições inválidas de status dos pedidos.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_order_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_has_completed_service boolean;
  v_has_unpaid_service boolean;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'entregue' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.order_items
      WHERE order_id = NEW.id
        AND item_type = 'servico'
        AND completed_at IS NOT NULL
    ) INTO v_has_completed_service;

    IF NOT COALESCE(v_has_completed_service, false) THEN
      RAISE EXCEPTION
        'Para marcar como Entregue, o serviço deve estar concluído primeiro';
    END IF;
  END IF;

  IF NEW.status = 'concluido' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.order_items
      WHERE order_id = NEW.id
        AND item_type <> 'produto'
        AND status <> 'cancelado'
        AND payment_status IS DISTINCT FROM 'pago'
    ) INTO v_has_unpaid_service;

    IF COALESCE(v_has_unpaid_service, false) THEN
      RAISE EXCEPTION
        'Para marcar como Concluído, todos os serviços devem estar pagos';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_status_validation ON public.orders;
CREATE TRIGGER trg_orders_status_validation
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_order_status_transition();

GRANT EXECUTE ON FUNCTION public.validate_order_status_transition() TO authenticated;

-- ----------------------------------------------------------------------------
-- MIGRATION 2/3: 20261011000002_add_partner_performance_metrics.sql
-- Métricas de desempenho dos parceiros (tempo médio, em aberto, parados).
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_partner_ranking();

CREATE OR REPLACE FUNCTION public.get_partner_ranking()
RETURNS TABLE (
  partner_id uuid,
  full_name text,
  photo_url text,
  total_services bigint,
  average_rating numeric,
  avg_duration_hours numeric,
  open_count bigint,
  overdue_count bigint,
  ranking_position bigint
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  RETURN QUERY
  WITH stats AS (
    SELECT
      p.id,
      p.full_name,
      p.photo_url,
      COALESCE(r.cnt, 0) AS completed_count,
      COALESCE(p.average_rating, 0) AS avg_rating,
      COALESCE(r.avg_hours, 0) AS avg_hours,
      COALESCE(o.open_cnt, 0) AS open_cnt,
      COALESCE(o.overdue_cnt, 0) AS overdue_cnt
    FROM public.partners p
    LEFT JOIN (
      SELECT
        COALESCE(accepted_by, partner_id) AS pid,
        COUNT(*) AS cnt,
        ROUND(AVG(
          EXTRACT(EPOCH FROM (completed_at - started_at)) / 3600.0
        )::numeric, 1) AS avg_hours
      FROM public.service_orders
      WHERE status = 'completed'
        AND started_at IS NOT NULL
        AND completed_at IS NOT NULL
        AND completed_at >= started_at
      GROUP BY 1
    ) r ON r.pid = p.id
    LEFT JOIN (
      SELECT
        COALESCE(accepted_by, partner_id) AS pid,
        COUNT(*) FILTER (WHERE status IN ('accepted', 'in_progress')) AS open_cnt,
        COUNT(*) FILTER (
          WHERE status IN ('accepted', 'in_progress')
            AND COALESCE(accepted_at, created_at) < now() - interval '7 days'
        ) AS overdue_cnt
      FROM public.service_orders
      GROUP BY 1
    ) o ON o.pid = p.id
    WHERE p.active = true
  )
  SELECT
    s.id,
    s.full_name,
    s.photo_url,
    s.completed_count,
    s.avg_rating,
    s.avg_hours,
    s.open_cnt,
    s.overdue_cnt,
    ROW_NUMBER() OVER (ORDER BY s.completed_count DESC, s.avg_rating DESC)
  FROM stats s;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_partner_ranking() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_partner_performance(p_partner_id uuid)
RETURNS TABLE (
  total_services bigint,
  average_rating numeric,
  avg_duration_hours numeric,
  open_count bigint,
  overdue_count bigint,
  completed_this_month bigint
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM public.service_orders
      WHERE COALESCE(accepted_by, partner_id) = p_partner_id AND status = 'completed')::bigint,
    COALESCE((SELECT average_rating FROM public.partners WHERE id = p_partner_id), 0),
    COALESCE((
      SELECT ROUND(AVG(EXTRACT(EPOCH FROM (completed_at - started_at)) / 3600.0)::numeric, 1)
      FROM public.service_orders
      WHERE COALESCE(accepted_by, partner_id) = p_partner_id
        AND status = 'completed'
        AND started_at IS NOT NULL AND completed_at IS NOT NULL
        AND completed_at >= started_at
    ), 0),
    (SELECT COUNT(*) FROM public.service_orders
      WHERE COALESCE(accepted_by, partner_id) = p_partner_id
        AND status IN ('accepted', 'in_progress'))::bigint,
    (SELECT COUNT(*) FROM public.service_orders
      WHERE COALESCE(accepted_by, partner_id) = p_partner_id
        AND status IN ('accepted', 'in_progress')
        AND COALESCE(accepted_at, created_at) < now() - interval '7 days')::bigint,
    (SELECT COUNT(*) FROM public.service_orders
      WHERE COALESCE(accepted_by, partner_id) = p_partner_id
        AND status = 'completed'
        AND completed_at >= date_trunc('month', now()))::bigint;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_partner_performance(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- MIGRATION 3/3: 20261013000001_add_partner_mp_oauth_token.sql
-- Tabela fechada p/ tokens OAuth do MP dos parceiros (split de comissão).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.partner_mp_tokens (
  partner_id uuid PRIMARY KEY REFERENCES public.partners(id) ON DELETE CASCADE,
  access_token text NOT NULL,
  refresh_token text,
  expires_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.partner_mp_tokens IS
  'Tokens OAuth do Mercado Pago por parceiro (usados como Bearer em pagamentos com split/application_fee). Segredos — leitura/escrita apenas via service_role (rotas server-side).';

ALTER TABLE public.partner_mp_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "no_client_access" ON public.partner_mp_tokens;
CREATE POLICY "no_client_access" ON public.partner_mp_tokens
  FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

REVOKE ALL ON public.partner_mp_tokens FROM anon, authenticated;

-- ============================================================================
-- FIM — após Run, você deve ver "Success. No rows returned"
-- ============================================================================
