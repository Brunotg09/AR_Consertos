-- ============================================================
-- CORREÇÃO FINAL: run_weekly_audit() - usa jsonb_set no EXCEPTION
-- ============================================================

CREATE OR REPLACE FUNCTION public.run_weekly_audit()
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE
  v_report jsonb := '{}';
  v_report_id uuid;
  v_slow_queries jsonb;
  v_top_tables jsonb;
  v_unused_indexes jsonb;
  v_vacuum_status jsonb;
  v_connections jsonb;
  v_errors jsonb;
  v_size jsonb;
  v_business jsonb;
  v_partners jsonb;
  v_gargalos jsonb;
BEGIN
  -- =============================================
  -- 1. MÉTRICAS DO BANCO (pg_stat_*)
  -- =============================================
  
  -- Top 10 queries mais lentas
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(s) - 'query' || jsonb_build_object(
      'query', CASE WHEN length(s.query) > 200 THEN left(s.query, 200) || '...' ELSE s.query END
    )), '[]'::jsonb) INTO v_slow_queries
    FROM (
      SELECT query, calls, mean_exec_time, stddev_exec_time, total_exec_time
      FROM pg_stat_statements
      WHERE calls > 10
      ORDER BY mean_exec_time DESC
      LIMIT 10
    ) s;
  EXCEPTION WHEN OTHERS THEN
    v_slow_queries := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{db,slow_queries}', v_slow_queries);

  -- Top 10 tabelas por tamanho
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) INTO v_top_tables
    FROM (
      SELECT relname as table, n_live_tup as live_rows, n_dead_tup as dead_rows,
             seq_scan, idx_scan, last_autovacuum, last_autoanalyze
      FROM pg_stat_user_tables
      ORDER BY n_live_tup DESC
      LIMIT 10
    ) t;
  EXCEPTION WHEN OTHERS THEN
    v_top_tables := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{db,top_tables}', v_top_tables);

  -- Índices não usados
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(i)), '[]'::jsonb) INTO v_unused_indexes
    FROM (
      SELECT indexrelname as index, relname as table,
             pg_size_pretty(pg_relation_size(indexrelid)) as size
      FROM pg_stat_user_indexes
      WHERE idx_scan = 0
        AND indexrelname NOT LIKE '%_pkey'
        AND indexrelname NOT LIKE '%_pk'
      LIMIT 20
    ) i;
  EXCEPTION WHEN OTHERS THEN
    v_unused_indexes := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{db,unused_indexes}', v_unused_indexes);

  -- Tabelas sem vacuum
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(v)), '[]'::jsonb) INTO v_vacuum_status
    FROM (
      SELECT relname as table, n_live_tup as live, n_dead_tup as dead,
             CASE WHEN n_live_tup > 0 THEN round((n_dead_tup::numeric / n_live_tup) * 100, 1) ELSE 0 END as dead_pct,
             last_autovacuum,
             (last_autovacuum IS NULL OR last_autovacuum < NOW() - INTERVAL '7 days') AND n_dead_tup > 1000 as needs_vacuum
      FROM pg_stat_user_tables
      WHERE (last_autovacuum IS NULL OR last_autovacuum < NOW() - INTERVAL '7 days')
        AND n_dead_tup > 1000
      ORDER BY n_dead_tup DESC
      LIMIT 10
    ) v;
  EXCEPTION WHEN OTHERS THEN
    v_vacuum_status := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{db,vacuum_status}', v_vacuum_status);

  -- Estatísticas de conexões
  BEGIN
    SELECT jsonb_build_object(
      'active_connections', count(*) FILTER (WHERE state = 'active'),
      'idle_connections', count(*) FILTER (WHERE state = 'idle'),
      'total_connections', count(*),
      'max_connections', current_setting('max_connections')::int
    ) INTO v_connections
    FROM pg_stat_activity
    WHERE backend_type = 'client backend';
  EXCEPTION WHEN OTHERS THEN
    v_connections := jsonb_build_object('active_connections',0,'idle_connections',0,'total_connections',0,'max_connections',100);
  END;
  v_report := jsonb_set(v_report, '{db,connections}', v_connections);

  -- Deadlocks na semana
  BEGIN
    SELECT jsonb_build_object(
      'deadlocks_7d', COALESCE(sum(deadlocks), 0),
      'conflicts_7d', COALESCE(sum(conflicts), 0)
    ) INTO v_errors
    FROM pg_stat_database
    WHERE datname = current_database();
  EXCEPTION WHEN OTHERS THEN
    v_errors := jsonb_build_object('deadlocks_7d',0,'conflicts_7d',0);
  END;
  v_report := jsonb_set(v_report, '{db,errors}', v_errors);

  -- Tamanho do banco
  BEGIN
    SELECT jsonb_build_object(
      'database_size', pg_size_pretty(pg_database_size(current_database())),
      'database_size_bytes', pg_database_size(current_database())
    ) INTO v_size
    FROM pg_database WHERE datname = current_database();
  EXCEPTION WHEN OTHERS THEN
    v_size := jsonb_build_object('database_size','0 bytes','database_size_bytes',0);
  END;
  v_report := jsonb_set(v_report, '{db,size}', v_size);

  -- =============================================
  -- 2. MÉTRICAS DE NEGÓCIO (últimos 7 dias)
  -- =============================================
  
  BEGIN
    SELECT jsonb_build_object(
      'os_created', count(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days'),
      'os_completed', count(*) FILTER (WHERE status = 'completed' AND completed_at > NOW() - INTERVAL '7 days'),
      'os_cancelled', count(*) FILTER (WHERE status = 'cancelled' AND updated_at > NOW() - INTERVAL '7 days'),
      'os_expired', count(*) FILTER (WHERE status = 'expired' AND updated_at > NOW() - INTERVAL '7 days'),
      
      'offers_created', count(*) FILTER (WHERE status = 'offered' AND created_at > NOW() - INTERVAL '7 days'),
      'offers_accepted', count(*) FILTER (WHERE status = 'accepted' AND accepted_at > NOW() - INTERVAL '7 days'),
      
      'conversion_rate', COALESCE(ROUND(
        (count(*) FILTER (WHERE status = 'accepted' AND accepted_at > NOW() - INTERVAL '7 days')::numeric /
         NULLIF(count(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days'), 0)) * 100,
        1
      ), 0),
      
      'avg_acceptance_hours', COALESCE(ROUND(
        AVG(EXTRACT(EPOCH FROM (accepted_at - created_at)) / 3600) FILTER (
          WHERE status = 'accepted' 
            AND accepted_at IS NOT NULL 
            AND accepted_at > NOW() - INTERVAL '7 days'
        ),
        1
      ), 0),
      
      'revenue_7d', COALESCE(SUM(commission_value) FILTER (
        WHERE status = 'completed' AND completed_at > NOW() - INTERVAL '7 days'
      ), 0)
      
    ) INTO v_business
    FROM service_orders;
  EXCEPTION WHEN OTHERS THEN
    v_business := jsonb_build_object('os_created',0,'os_completed',0,'os_cancelled',0,'os_expired',0,'offers_created',0,'offers_accepted',0,'conversion_rate',0,'avg_acceptance_hours',0,'revenue_7d',0);
  END;
  v_report := jsonb_set(v_report, '{business}', v_business);

  -- Parceiros ativos
  BEGIN
    SELECT jsonb_build_object(
      'active_partners', count(*) FILTER (WHERE active = true),
      'total_partners', count(*)
    ) INTO v_partners
    FROM partners;
  EXCEPTION WHEN OTHERS THEN
    v_partners := jsonb_build_object('active_partners',0,'total_partners',0);
  END;
  v_report := jsonb_set(v_report, '{business,partners}', v_partners);

  -- =============================================
  -- 3. GARGALOS DETECTADOS
  -- =============================================
  
  BEGIN
    SELECT COALESCE(jsonb_agg(to_jsonb(g)), '[]'::jsonb) INTO v_gargalos
    FROM (
      SELECT * FROM (
        SELECT 'Query sem índice: ' || left(s.query, 100) AS gargalo, 'high' AS severity
        FROM pg_stat_statements s
        JOIN pg_stat_user_tables t ON s.query LIKE '%' || t.relname || '%'
        WHERE t.seq_scan > t.idx_scan * 2
          AND t.n_live_tup > 10000
          AND s.calls > 100
        LIMIT 5
      ) q1
      UNION ALL
      SELECT * FROM (
        SELECT 'Tabela precisa de vacuum: ' || relname || ' (' || n_dead_tup || ' dead rows)' AS gargalo, 'medium' AS severity
        FROM pg_stat_user_tables
        WHERE n_dead_tup > 1000
          AND n_dead_tup > n_live_tup * 0.1
          AND (last_autovacuum IS NULL OR last_autovacuum < NOW() - INTERVAL '7 days')
        LIMIT 5
      ) q2
      UNION ALL
      SELECT * FROM (
        SELECT 'Conexões: ' || conn_cnt || '/' || current_setting('max_connections') AS gargalo,
               CASE WHEN conn_cnt > current_setting('max_connections')::int * 0.8 THEN 'high' ELSE 'medium' END AS severity
        FROM (SELECT count(*) as conn_cnt FROM pg_stat_activity WHERE backend_type = 'client backend') c
        WHERE conn_cnt > 10
      ) q3
      UNION ALL
      SELECT * FROM (
        SELECT 'Índice não usado: ' || indexrelname || ' em ' || relname AS gargalo, 'low' AS severity
        FROM pg_stat_user_indexes
        WHERE idx_scan = 0
          AND indexrelname NOT LIKE '%_pkey'
          AND indexrelname NOT LIKE '%_pk'
        LIMIT 5
      ) q4
    ) g;
  EXCEPTION WHEN OTHERS THEN
    v_gargalos := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{gargalos}', v_gargalos);

  -- =============================================
  -- 4. SALVAR RELATÓRIO
  -- =============================================
  
  INSERT INTO public.audit_reports (
    report_type, report_data, period_start, period_end, created_by, metadata
  ) VALUES (
    'weekly', v_report, NOW() - INTERVAL '7 days', NOW(), auth.uid(),
    jsonb_build_object(
      'generated_by', 'run_weekly_audit()',
      'pg_stat_statements_enabled', EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'),
      'version', '1.1'
    )
  )
  RETURNING id INTO v_report_id;
  
  RETURN v_report_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.run_weekly_audit() TO authenticated;
GRANT EXECUTE ON FUNCTION public.run_weekly_audit() TO service_role;