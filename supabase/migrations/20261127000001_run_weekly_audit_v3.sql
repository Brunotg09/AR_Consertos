-- ============================================================
-- run_weekly_audit() v3 — thresholds corrigidos + métricas gerais
-- ============================================================

DROP FUNCTION IF EXISTS public.run_weekly_audit();

CREATE OR REPLACE FUNCTION public.run_weekly_audit()
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_db jsonb := '{}';
  v_business jsonb := '{}';
  v_gargalos jsonb := '[]'::jsonb;
  v_report jsonb;
  v_report_id uuid;
  v_tmp jsonb;
  v_g jsonb;
BEGIN
  -- ===== DB =====
  BEGIN
    SELECT jsonb_build_object(
      'database_size', pg_size_pretty(pg_database_size(current_database())),
      'database_size_bytes', pg_database_size(current_database())
    ) INTO v_tmp;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('database_size', 'N/A', 'database_size_bytes', 0);
  END;
  v_db := v_db || jsonb_build_object('size', COALESCE(v_tmp, '{}'::jsonb));

  BEGIN
    SELECT jsonb_build_object(
      'active_connections', count(*) FILTER (WHERE state = 'active'),
      'idle_connections', count(*) FILTER (WHERE state = 'idle'),
      'total_connections', count(*),
      'max_connections', current_setting('max_connections')::int
    ) INTO v_tmp FROM pg_stat_activity WHERE backend_type = 'client backend';
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('active_connections',0,'idle_connections',0,'total_connections',0,'max_connections',100);
  END;
  v_db := v_db || jsonb_build_object('connections', COALESCE(v_tmp, '{}'::jsonb));

  BEGIN
    SELECT jsonb_build_object(
      'deadlocks_7d', COALESCE(sum(deadlocks), 0),
      'conflicts_7d', COALESCE(sum(conflicts), 0),
      'tup_returned_7d', COALESCE(sum(tup_returned), 0),
      'tup_fetched_7d', COALESCE(sum(tup_fetched), 0),
      'blks_read', COALESCE(sum(blks_read), 0),
      'blks_hit', COALESCE(sum(blks_hit), 0)
    ) INTO v_tmp FROM pg_stat_database WHERE datname = current_database();
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('deadlocks_7d',0,'conflicts_7d',0,'tup_returned_7d',0,'tup_fetched_7d',0,'blks_read',0,'blks_hit',0);
  END;
  v_db := v_db || jsonb_build_object('errors', COALESCE(v_tmp, '{}'::jsonb));

  -- Cache hit ratio
  BEGIN
    SELECT jsonb_build_object(
      'cache_hit_ratio', CASE WHEN sum(blks_hit) + sum(blks_read) > 0
        THEN round((sum(blks_hit)::numeric / (sum(blks_hit) + sum(blks_read))) * 100, 1)
        ELSE 0 END
    ) INTO v_tmp FROM pg_stat_database WHERE datname = current_database();
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('cache_hit_ratio', 0);
  END;
  v_db := v_db || jsonb_build_object('performance', COALESCE(v_tmp, '{}'::jsonb));

  -- Queries lentas (threshold baixado: >50ms)
  BEGIN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'query', CASE WHEN length(s.query) > 200 THEN left(s.query,200)||'...' ELSE s.query END,
        'calls', s.calls, 'mean_ms', round(s.mean_exec_time::numeric,2),
        'p95_ms', round(s.stddev_exec_time::numeric,2), 'total_ms', round(s.total_exec_time::numeric,2)
      )
    ), '[]'::jsonb) INTO v_tmp
    FROM (SELECT query, calls, mean_exec_time, stddev_exec_time, total_exec_time
      FROM pg_stat_statements WHERE calls > 3 AND mean_exec_time > 50
      ORDER BY mean_exec_time DESC LIMIT 10) s;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := '[]'::jsonb;
  END;
  v_db := v_db || jsonb_build_object('slow_queries', COALESCE(v_tmp, '[]'::jsonb));

  -- Top tabelas
  BEGIN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('table', t.relname, 'live_rows', t.n_live_tup, 'dead_rows', t.n_dead_tup,
        'seq_scan', t.seq_scan, 'idx_scan', t.idx_scan, 'last_vacuum', t.last_autovacuum)
    ), '[]'::jsonb) INTO v_tmp
    FROM (SELECT relname, n_live_tup, n_dead_tup, seq_scan, idx_scan, last_autovacuum
      FROM pg_stat_user_tables WHERE n_live_tup > 0
      ORDER BY n_live_tup DESC LIMIT 10) t;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := '[]'::jsonb;
  END;
  v_db := v_db || jsonb_build_object('top_tables', COALESCE(v_tmp, '[]'::jsonb));

  -- Índices não usados
  BEGIN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('index', i.indexrelname, 'table', i.relname,
        'size', pg_size_pretty(pg_relation_size(i.indexrelid)))
    ), '[]'::jsonb) INTO v_tmp
    FROM (SELECT indexrelname, relname, indexrelid FROM pg_stat_user_indexes
      WHERE idx_scan = 0 AND indexrelname NOT LIKE '%_pkey' AND indexrelname NOT LIKE '%_pk' AND indexrelname NOT LIKE 'pg_%'
      ORDER BY pg_relation_size(indexrelid) DESC LIMIT 15) i;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := '[]'::jsonb;
  END;
  v_db := v_db || jsonb_build_object('unused_indexes', COALESCE(v_tmp, '[]'::jsonb));

  -- Vacuum pendente (threshold baixado: >50 dead rows)
  BEGIN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('table', v.relname, 'live_rows', v.n_live_tup, 'dead_rows', v.n_dead_tup,
        'dead_pct', CASE WHEN v.n_live_tup > 0 THEN round((v.n_dead_tup::numeric/v.n_live_tup)*100,1) ELSE 0 END,
        'last_autovacuum', v.last_autovacuum)
    ), '[]'::jsonb) INTO v_tmp
    FROM (SELECT relname, n_live_tup, n_dead_tup, last_autovacuum FROM pg_stat_user_tables
      WHERE n_dead_tup > 50 AND (n_live_tup = 0 OR n_dead_tup > n_live_tup * 0.1)
      ORDER BY n_dead_tup DESC LIMIT 10) v;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := '[]'::jsonb;
  END;
  v_db := v_db || jsonb_build_object('vacuum_status', COALESCE(v_tmp, '[]'::jsonb));

  -- ===== NEGÓCIO (7 dias + gerais) =====
  BEGIN
    SELECT jsonb_build_object(
      -- Últimos 7 dias
      'os_created_7d', count(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days'),
      'os_completed_7d', count(*) FILTER (WHERE status = 'completed' AND completed_at > NOW() - INTERVAL '7 days'),
      'os_cancelled_7d', count(*) FILTER (WHERE status = 'cancelled' AND updated_at > NOW() - INTERVAL '7 days'),
      'os_expired_7d', count(*) FILTER (WHERE status = 'expired' AND updated_at > NOW() - INTERVAL '7 days'),
      'os_in_progress', count(*) FILTER (WHERE status IN ('in_progress','assigned_partner','assigned_tech')),
      'os_pending', count(*) FILTER (WHERE status = 'pending'),
      'offers_created_7d', count(*) FILTER (WHERE status = 'offered' AND created_at > NOW() - INTERVAL '7 days'),
      'offers_accepted_7d', count(*) FILTER (WHERE status = 'accepted' AND accepted_at > NOW() - INTERVAL '7 days'),
      'conversion_rate_7d', COALESCE(ROUND(
        (count(*) FILTER (WHERE status = 'accepted' AND accepted_at > NOW() - INTERVAL '7 days')::numeric /
         NULLIF(count(*) FILTER (WHERE status IN ('offered','accepted') AND created_at > NOW() - INTERVAL '7 days'), 0)) * 100, 1), 0),
      'avg_acceptance_hours', COALESCE(ROUND(
        AVG(EXTRACT(EPOCH FROM (accepted_at - created_at)) / 3600) FILTER (
          WHERE status = 'accepted' AND accepted_at IS NOT NULL), 1), 0),
      'revenue_7d', COALESCE(SUM(commission_value) FILTER (
        WHERE status = 'completed' AND completed_at > NOW() - INTERVAL '7 days'), 0),
      -- Gerais (todos os tempos)
      'total_os_all', count(*),
      'total_completed', count(*) FILTER (WHERE status = 'completed'),
      'total_cancelled', count(*) FILTER (WHERE status = 'cancelled'),
      'total_expired', count(*) FILTER (WHERE status = 'expired'),
      'total_offers_accepted', count(*) FILTER (WHERE status = 'accepted'),
      'total_revenue_all', COALESCE(SUM(commission_value), 0),
      'avg_rating', COALESCE(ROUND(AVG(rating) FILTER (WHERE rating IS NOT NULL), 1), 0),
      'total_ratings', count(*) FILTER (WHERE rating IS NOT NULL)
    ) INTO v_business FROM service_orders;
  EXCEPTION WHEN OTHERS THEN
    v_business := jsonb_build_object('os_created_7d',0,'os_completed_7d',0,'os_cancelled_7d',0,'os_expired_7d',0,'os_in_progress',0,'os_pending',0,'offers_created_7d',0,'offers_accepted_7d',0,'conversion_rate_7d',0,'avg_acceptance_hours',0,'revenue_7d',0,'total_os_all',0,'total_completed',0,'total_cancelled',0,'total_expired',0,'total_offers_accepted',0,'total_revenue_all',0,'avg_rating',0,'total_ratings',0);
  END;

  BEGIN
    SELECT jsonb_build_object('active_partners', count(*) FILTER (WHERE active = true), 'total_partners', count(*))
    INTO v_tmp FROM partners;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('active_partners',0,'total_partners',0);
  END;
  v_business := v_business || jsonb_build_object('partners', COALESCE(v_tmp, '{}'::jsonb));

  -- ===== GARGALOS (thresholds corrigidos) =====

  -- Queries lentas (>100ms, >5 calls)
  BEGIN
    SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g FROM (
      SELECT 'Query lenta (' || round(s.mean_exec_time::numeric,0) || 'ms): ' || left(s.query, 80) AS gargalo,
             CASE WHEN s.mean_exec_time > 1000 THEN 'high' ELSE 'medium' END AS severity
      FROM pg_stat_statements s
      WHERE s.mean_exec_time > 100 AND s.calls > 5
        AND s.query NOT LIKE 'pg_%' AND s.query NOT LIKE 'SET %' AND s.query NOT LIKE 'SHOW %'
      ORDER BY s.mean_exec_time DESC LIMIT 5) sub;
    IF v_g != '[]'::jsonb THEN v_gargalos := v_gargalos || v_g; END IF;
  EXCEPTION WHEN OTHERS THEN NULL; END;

  -- Vacuum pendente (>50 dead rows)
  BEGIN
    SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g FROM (
      SELECT relname || ': ' || n_dead_tup || ' dead rows (' ||
             CASE WHEN n_live_tup > 0 THEN round((n_dead_tup::numeric/n_live_tup)*100,0)::text ELSE '100' END ||
             '% do total)' AS gargalo,
             CASE WHEN n_dead_tup > 500 THEN 'high' WHEN n_dead_tup > 100 THEN 'medium' ELSE 'low' END AS severity
      FROM pg_stat_user_tables
      WHERE n_dead_tup > 50 AND (n_live_tup = 0 OR n_dead_tup > n_live_tup * 0.1)
      ORDER BY n_dead_tup DESC LIMIT 5) sub;
    IF v_g != '[]'::jsonb THEN v_gargalos := v_gargalos || v_g; END IF;
  EXCEPTION WHEN OTHERS THEN NULL; END;

  -- Conexões (>3)
  BEGIN
    SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g FROM (
      SELECT 'Conexões: ' || count(*) || '/' || current_setting('max_connections') ||
             ' (' || round((count(*)::numeric / current_setting('max_connections')::int) * 100, 0) || '% do máximo)' AS gargalo,
             CASE WHEN count(*) > current_setting('max_connections')::int * 0.7 THEN 'high'
                  WHEN count(*) > current_setting('max_connections')::int * 0.4 THEN 'medium'
                  ELSE 'low' END AS severity
      FROM pg_stat_activity WHERE backend_type = 'client backend'
      HAVING count(*) > 3) sub;
    IF v_g != '[]'::jsonb THEN v_gargalos := v_gargalos || v_g; END IF;
  EXCEPTION WHEN OTHERS THEN NULL; END;

  -- Índices não usados (sempre mostrar, é waste de espaço)
  BEGIN
    SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g FROM (
      SELECT indexrelname || ' em ' || relname || ' (' || pg_size_pretty(pg_relation_size(indexrelid)) || ' ocioso)' AS gargalo,
             CASE WHEN pg_relation_size(indexrelid) > 1048576 THEN 'medium' ELSE 'low' END AS severity
      FROM pg_stat_user_indexes
      WHERE idx_scan = 0 AND indexrelname NOT LIKE '%_pkey' AND indexrelname NOT LIKE '%_pk' AND indexrelname NOT LIKE 'pg_%'
      ORDER BY pg_relation_size(indexrelid) DESC LIMIT 5) sub;
    IF v_g != '[]'::jsonb THEN v_gargalos := v_gargalos || v_g; END IF;
  EXCEPTION WHEN OTHERS THEN NULL; END;

  -- seq_scan alto (>50 seq_scan, seq > idx*3, >100 rows)
  BEGIN
    SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g FROM (
      SELECT relname || ': seq_scan=' || seq_scan || ' vs idx_scan=' || COALESCE(idx_scan,0) ||
             ' (' || n_live_tup || ' linhas)' AS gargalo,
             CASE WHEN seq_scan > 1000 THEN 'high' ELSE 'medium' END AS severity
      FROM pg_stat_user_tables
      WHERE seq_scan > 50 AND seq_scan > COALESCE(idx_scan,0) * 3 AND n_live_tup > 100
      ORDER BY seq_scan DESC LIMIT 5) sub;
    IF v_g != '[]'::jsonb THEN v_gargalos := v_gargalos || v_g; END IF;
  EXCEPTION WHEN OTHERS THEN NULL; END;

  -- Cache hit ratio baixo (<90%)
  BEGIN
    SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g FROM (
      SELECT 'Cache hit ratio: ' || round((sum(blks_hit)::numeric / NULLIF(sum(blks_hit) + sum(blks_read), 0)) * 100, 1) ||
             '% (ideal >95%)' AS gargalo,
             CASE WHEN (sum(blks_hit)::numeric / NULLIF(sum(blks_hit) + sum(blks_read), 0)) * 100 < 80 THEN 'high'
                  WHEN (sum(blks_hit)::numeric / NULLIF(sum(blks_hit) + sum(blks_read), 0)) * 100 < 90 THEN 'medium'
                  ELSE 'low' END AS severity
      FROM pg_stat_database WHERE datname = current_database()
      HAVING (sum(blks_hit)::numeric / NULLIF(sum(blks_hit) + sum(blks_read), 0)) * 100 < 95
        AND sum(blks_hit) + sum(blks_read) > 100) sub;
    IF v_g != '[]'::jsonb THEN v_gargalos := v_gargalos || v_g; END IF;
  EXCEPTION WHEN OTHERS THEN NULL; END;

  -- Tabelas sem vacuum há muito tempo
  BEGIN
    SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g FROM (
      SELECT relname || ': vacuum nunca executado ou há mais de 30 dias' AS gargalo,
             CASE WHEN last_autovacuum IS NULL AND n_live_tup > 50 THEN 'medium' ELSE 'low' END AS severity
      FROM pg_stat_user_tables
      WHERE (last_autovacuum IS NULL OR last_autovacuum < NOW() - INTERVAL '30 days')
        AND n_live_tup > 50
      ORDER BY n_live_tup DESC LIMIT 5) sub;
    IF v_g != '[]'::jsonb THEN v_gargalos := v_gargalos || v_g; END IF;
  EXCEPTION WHEN OTHERS THEN NULL; END;

  -- ===== MONTAR RELATÓRIO =====
  v_report := jsonb_build_object(
    'db', v_db,
    'business', v_business,
    'gargalos', v_gargalos
  );

  INSERT INTO public.audit_reports (report_type, report_data, period_start, period_end, created_by, metadata)
  VALUES ('weekly', v_report, NOW() - INTERVAL '7 days', NOW(), auth.uid(),
    jsonb_build_object('generated_by','run_weekly_audit()','version','3.0'))
  RETURNING id INTO v_report_id;

  RETURN v_report_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.run_weekly_audit() TO authenticated;
GRANT EXECUTE ON FUNCTION public.run_weekly_audit() TO service_role;
