-- ============================================================
-- CORREÇÃO: send_pending_audit_emails() — retorna pendentes SEM marcar
-- Quem marca como enviado é o Edge Function send-email (type=send_pending_audits)
-- ============================================================

DROP FUNCTION IF EXISTS public.send_pending_audit_emails();

CREATE OR REPLACE FUNCTION public.send_pending_audit_emails()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_reports jsonb;
  v_count integer := 0;
BEGIN
  -- Buscar relatórios pendentes (últimos 7 dias) — NÃO marcar aqui
  SELECT COALESCE(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_reports
  FROM (
    SELECT id, report_type, report_data
    FROM public.audit_reports
    WHERE emailed = false
      AND created_at > NOW() - INTERVAL '7 days'
    ORDER BY created_at ASC
    LIMIT 10
  ) r;

  SELECT COALESCE(jsonb_array_length(v_reports), 0) INTO v_count;

  -- Retornar dados; o Edge Function buscará e marcará após envio
  RETURN jsonb_build_object(
    'success', true,
    'pending', v_count,
    'reports', v_reports
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.send_pending_audit_emails() TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_pending_audit_emails() TO service_role;
