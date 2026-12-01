-- ============================================================================
-- CORREÇÃO: get_partner_ranking e get_partner_performance ficaram QUEBRADAS
-- (erro "column reference is ambiguous") por causa de colunas de retorno da
-- função colidindo com colunas das tabelas. Este script recria as duas com
-- referências qualificadas (alias p. / so.). Idempotente — rode no SQL Editor.
-- ============================================================================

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
        COALESCE(so.accepted_by, so.partner_id) AS pid,
        COUNT(*) AS cnt,
        ROUND(AVG(
          EXTRACT(EPOCH FROM (so.completed_at - so.started_at)) / 3600.0
        )::numeric, 1) AS avg_hours
      FROM public.service_orders so
      WHERE so.status = 'completed'
        AND so.started_at IS NOT NULL
        AND so.completed_at IS NOT NULL
        AND so.completed_at >= so.started_at
      GROUP BY 1
    ) r ON r.pid = p.id
    LEFT JOIN (
      SELECT
        COALESCE(so.accepted_by, so.partner_id) AS pid,
        COUNT(*) FILTER (WHERE so.status IN ('accepted', 'in_progress')) AS open_cnt,
        COUNT(*) FILTER (
          WHERE so.status IN ('accepted', 'in_progress')
            AND COALESCE(so.accepted_at, so.created_at) < now() - interval '7 days'
        ) AS overdue_cnt
      FROM public.service_orders so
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
    (SELECT COUNT(*) FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id AND so.status = 'completed')::bigint,
    COALESCE((SELECT p.average_rating FROM public.partners p WHERE p.id = p_partner_id), 0),
    COALESCE((
      SELECT ROUND(AVG(EXTRACT(EPOCH FROM (so.completed_at - so.started_at)) / 3600.0)::numeric, 1)
      FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
        AND so.status = 'completed'
        AND so.started_at IS NOT NULL AND so.completed_at IS NOT NULL
        AND so.completed_at >= so.started_at
    ), 0),
    (SELECT COUNT(*) FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
        AND so.status IN ('accepted', 'in_progress'))::bigint,
    (SELECT COUNT(*) FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
        AND so.status IN ('accepted', 'in_progress')
        AND COALESCE(so.accepted_at, so.created_at) < now() - interval '7 days')::bigint,
    (SELECT COUNT(*) FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
        AND so.status = 'completed'
        AND so.completed_at >= date_trunc('month', now()))::bigint;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_partner_performance(uuid) TO authenticated;
