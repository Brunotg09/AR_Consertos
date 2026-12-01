-- ============================================================
-- run_weekly_audit() v2 — métricas reais com tratamento de erro robusto
-- ============================================================

DROP FUNCTION IF EXISTS public.run_weekly_audit();

CREATE OR REPLACE FUNCTION public.run_weekly_audit()
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, extensions AS $$
DECLARE
  v_report jsonb := '{}';
  v_report_id uuid;
  v_tmp jsonb;
BEGIN
  -- =============================================
  -- 1. DB: Tamanho do banco
  -- =============================================
  BEGIN
    SELECT jsonb_build_object(
      'database_size', pg_size_pretty(pg_database_size(current_database())),
      'database_size_bytes', pg_database_size(current_database())
    ) INTO v_tmp;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('database_size', 'N/A', 'database_size_bytes', 0);
  END;
  v_report := jsonb_set(v_report, '{db,size}', COALESCE(v_tmp, '{}'::jsonb));

  -- =============================================
  -- 2. DB: Conexões
  -- =============================================
  BEGIN
    SELECT jsonb_build_object(
      'active_connections', count(*) FILTER (WHERE state = 'active'),
      'idle_connections', count(*) FILTER (WHERE state = 'idle'),
      'total_connections', count(*),
      'max_connections', current_setting('max_connections')::int
    ) INTO v_tmp
    FROM pg_stat_activity
    WHERE backend_type = 'client backend';
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('active_connections', 0, 'idle_connections', 0, 'total_connections', 0, 'max_connections', 100);
  END;
  v_report := jsonb_set(v_report, '{db,connections}', COALESCE(v_tmp, '{}'::jsonb));

  -- =============================================
  -- 3. DB: Deadlocks e conflitos
  -- =============================================
  BEGIN
    SELECT jsonb_build_object(
      'deadlocks_7d', COALESCE(sum(deadlocks), 0),
      'conflicts_7d', COALESCE(sum(conflicts), 0)
    ) INTO v_tmp
    FROM pg_stat_database
    WHERE datname = current_database();
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('deadlocks_7d', 0, 'conflicts_7d', 0);
  END;
  v_report := jsonb_set(v_report, '{db,errors}', COALESCE(v_tmp, '{}'::jsonb));

  -- =============================================
  -- 4. DB: Top 10 queries mais lentas (pg_stat_statements)
  -- =============================================
  BEGIN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'query', CASE WHEN length(s.query) > 200 THEN left(s.query, 200) || '...' ELSE s.query END,
        'calls', s.calls,
        'mean_ms', round(s.mean_exec_time::numeric, 2),
        'p95_ms', round(s.stddev_exec_time::numeric, 2),
        'total_ms', round(s.total_exec_time::numeric, 2)
      )
    ), '[]'::jsonb) INTO v_tmp
    FROM (
      SELECT query, calls, mean_exec_time, stddev_exec_time, total_exec_time
      FROM pg_stat_statements
      WHERE calls > 5
        AND mean_exec_time > 10
      ORDER BY mean_exec_time DESC
      LIMIT 10
    ) s;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{db,slow_queries}', COALESCE(v_tmp, '[]'::jsonb));

  -- =============================================
  -- 5. DB: Top 10 tabelas por tamanho
  -- =============================================
  BEGIN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'table', t.relname,
        'live_rows', t.n_live_tup,
        'dead_rows', t.n_dead_tup,
        'seq_scan', t.seq_scan,
        'idx_scan', t.idx_scan,
        'last_vacuum', t.last_autovacuum
      )
    ), '[]'::jsonb) INTO v_tmp
    FROM (
      SELECT relname, n_live_tup, n_dead_tup, seq_scan, idx_scan, last_autovacuum
      FROM pg_stat_user_tables
      WHERE n_live_tup > 0
      ORDER BY n_live_tup DESC
      LIMIT 10
    ) t;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{db,top_tables}', COALESCE(v_tmp, '[]'::jsonb));

  -- =============================================
  -- 6. DB: Índices não usados
  -- =============================================
  BEGIN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'index', i.indexrelname,
        'table', i.relname,
        'size', pg_size_pretty(pg_relation_size(i.indexrelid))
      )
    ), '[]'::jsonb) INTO v_tmp
    FROM (
      SELECT indexrelname, relname, indexrelid
      FROM pg_stat_user_indexes
      WHERE idx_scan = 0
        AND indexrelname NOT LIKE '%_pkey'
        AND indexrelname NOT LIKE '%_pk'
        AND indexrelname NOT LIKE 'pg_%'
      ORDER BY pg_relation_size(indexrelid) DESC
      LIMIT 15
    ) i;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{db,unused_indexes}', COALESCE(v_tmp, '[]'::jsonb));

  -- =============================================
  -- 7. DB: Tabelas com muitas dead rows (precisa vacuum)
  -- =============================================
  BEGIN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'table', v.relname,
        'live_rows', v.n_live_tup,
        'dead_rows', v.n_dead_tup,
        'dead_pct', CASE WHEN v.n_live_tup > 0 THEN round((v.n_dead_tup::numeric / v.n_live_tup) * 100, 1) ELSE 0 END,
        'last_autovacuum', v.last_autovacuum
      )
    ), '[]'::jsonb) INTO v_tmp
    FROM (
      SELECT relname, n_live_tup, n_dead_tup, last_autovacuum
      FROM pg_stat_user_tables
      WHERE n_dead_tup > 100
        AND (n_live_tup = 0 OR n_dead_tup > n_live_tup * 0.1)
      ORDER BY n_dead_tup DESC
      LIMIT 10
    ) v;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := '[]'::jsonb;
  END;
  v_report := jsonb_set(v_report, '{db,vacuum_status}', COALESCE(v_tmp, '[]'::jsonb));

  -- =============================================
  -- 8. MÉTRICAS DE NEGÓCIO (service_orders — últimos 7 dias)
  -- =============================================
  BEGIN
    SELECT jsonb_build_object(
      'os_created', count(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days'),
      'os_completed', count(*) FILTER (WHERE status = 'completed' AND completed_at > NOW() - INTERVAL '7 days'),
      'os_cancelled', count(*) FILTER (WHERE status = 'cancelled' AND updated_at > NOW() - INTERVAL '7 days'),
      'os_expired', count(*) FILTER (WHERE status = 'expired' AND updated_at > NOW() - INTERVAL '7 days'),
      'os_in_progress', count(*) FILTER (WHERE status IN ('in_progress', 'assigned_partner', 'assigned_tech') AND updated_at > NOW() - INTERVAL '7 days'),
      'os_pending', count(*) FILTER (WHERE status = 'pending' AND created_at > NOW() - INTERVAL '7 days'),

      'offers_created', count(*) FILTER (WHERE status = 'offered' AND created_at > NOW() - INTERVAL '7 days'),
      'offers_accepted', count(*) FILTER (WHERE status = 'accepted' AND accepted_at > NOW() - INTERVAL '7 days'),

      'conversion_rate', COALESCE(ROUND(
        (count(*) FILTER (WHERE status = 'accepted' AND accepted_at > NOW() - INTERVAL '7 days')::numeric /
         NULLIF(count(*) FILTER (WHERE status IN ('offered', 'accepted') AND created_at > NOW() - INTERVAL '7 days'), 0)) * 100,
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
      ), 0),

      'total_revenue_all', COALESCE(SUM(commission_value), 0),
      'total_os_all', count(*)
    ) INTO v_tmp
    FROM service_orders;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object(
      'os_created', 0, 'os_completed', 0, 'os_cancelled', 0, 'os_expired', 0,
      'os_in_progress', 0, 'os_pending', 0, 'offers_created', 0, 'offers_accepted', 0,
      'conversion_rate', 0, 'avg_acceptance_hours', 0, 'revenue_7d', 0,
      'total_revenue_all', 0, 'total_os_all', 0
    );
  END;
  v_report := jsonb_set(v_report, '{business}', COALESCE(v_tmp, '{}'::jsonb));

  -- =============================================
  -- 9. Parceiros
  -- =============================================
  BEGIN
    SELECT jsonb_build_object(
      'active_partners', count(*) FILTER (WHERE active = true),
      'total_partners', count(*)
    ) INTO v_tmp
    FROM partners;
  EXCEPTION WHEN OTHERS THEN
    v_tmp := jsonb_build_object('active_partners', 0, 'total_partners', 0);
  END;
  v_report := jsonb_set(v_report, '{business,partners}', COALESCE(v_tmp, '{}'::jsonb));

  -- =============================================
  -- 10. GARGALOS DETECTADOS
  -- =============================================
  DECLARE
    v_gargalos jsonb := '[]'::jsonb;
    v_g jsonb;
  BEGIN
    -- 10a. Queries lentas sem índice (seq_scan alto)
    BEGIN
      SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g
      FROM (
        SELECT
          'Query lenta sem índice: ' || left(s.query, 80) AS gargalo,
          'high' AS severity
        FROM pg_stat_statements s
        WHERE s.mean_exec_time > 500
          AND s.calls > 20
          AND s.query NOT LIKE 'pg_%'
          AND s.query NOT LIKE 'SET %'
          AND s.query NOT LIKE 'SHOW %'
        ORDER BY s.mean_exec_time DESC
        LIMIT 5
      ) sub;
      IF v_g != '[]'::jsonb THEN
        v_gargalos := v_gargalos || v_g;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    -- 10b. Tabelas com muitas dead rows
    BEGIN
      SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g
      FROM (
        SELECT
          'Tabela precisa de vacuum: ' || relname || ' (' || n_dead_tup || ' dead rows, ' ||
          CASE WHEN n_live_tup > 0 THEN round((n_dead_tup::numeric / n_live_tup) * 100, 1)::text ELSE '100' END || '% dead)' AS gargalo,
          CASE WHEN n_dead_tup > 10000 THEN 'high' ELSE 'medium' END AS severity
        FROM pg_stat_user_tables
        WHERE n_dead_tup > 500
          AND (n_live_tup = 0 OR n_dead_tup > n_live_tup * 0.15)
        ORDER BY n_dead_tup DESC
        LIMIT 5
      ) sub;
      IF v_g != '[]'::jsonb THEN
        v_gargalos := v_gargalos || v_g;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    -- 10c. Conexões altas
    BEGIN
      SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g
      FROM (
        SELECT
          'Conexões: ' || count(*) || '/' || current_setting('max_connections') AS gargalo,
          CASE WHEN count(*) > current_setting('max_connections')::int * 0.8 THEN 'high' ELSE 'medium' END AS severity
        FROM pg_stat_activity
        WHERE backend_type = 'client backend'
        HAVING count(*) > 5
      ) sub;
      IF v_g != '[]'::jsonb THEN
        v_gargalos := v_gargalos || v_g;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    -- 10d. Índices não usados (maior impacto primeiro)
    BEGIN
      SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g
      FROM (
        SELECT
          'Índice não usado: ' || indexrelname || ' em ' || relname ||
          ' (' || pg_size_pretty(pg_relation_size(indexrelid)) || ')' AS gargalo,
          CASE WHEN pg_relation_size(indexrelid) > 1048576 THEN 'medium' ELSE 'low' END AS severity
        FROM pg_stat_user_indexes
        WHERE idx_scan = 0
          AND indexrelname NOT LIKE '%_pkey'
          AND indexrelname NOT LIKE '%_pk'
          AND indexrelname NOT LIKE 'pg_%'
        ORDER BY pg_relation_size(indexrelid) DESC
        LIMIT 5
      ) sub;
      IF v_g != '[]'::jsonb THEN
        v_gargalos := v_gargalos || v_g;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    -- 10e. Tabelas sem índice de busca (seq_scan > idx_scan * 3 e muitas linhas)
    BEGIN
      SELECT COALESCE(jsonb_agg(g), '[]'::jsonb) INTO v_g
      FROM (
        SELECT
          'Tabela com seq_scan alto: ' || relname ||
          ' (seq: ' || seq_scan || ', idx: ' || COALESCE(idx_scan, 0) || ', rows: ' || n_live_tup || ')' AS gargalo,
          'medium' AS severity
        FROM pg_stat_user_tables
        WHERE seq_scan > 100
          AND seq_scan > COALESCE(idx_scan, 0) * 3
          AND n_live_tup > 1000
        ORDER BY seq_scan DESC
        LIMIT 5
      ) sub;
      IF v_g != '[]'::jsonb THEN
        v_gargalos := v_gargalos || v_g;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;

    v_report := jsonb_set(v_report, '{gargalos}', v_gargalos);
  END;

  -- =============================================
  -- 11. SALVAR RELATÓRIO
  -- =============================================
  INSERT INTO public.audit_reports (
    report_type, report_data, period_start, period_end, created_by, metadata
  ) VALUES (
    'weekly', v_report, NOW() - INTERVAL '7 days', NOW(), auth.uid(),
    jsonb_build_object(
      'generated_by', 'run_weekly_audit()',
      'pg_stat_statements_enabled', EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'),
      'version', '2.0'
    )
  )
  RETURNING id INTO v_report_id;

  RETURN v_report_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.run_weekly_audit() TO authenticated;
GRANT EXECUTE ON FUNCTION public.run_weekly_audit() TO service_role;
