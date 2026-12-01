-- ============================================================
-- MIGRATION: Tabela de Auditorias Semanais
-- Data: 2026-11-25
-- ============================================================

-- Tabela para armazenar relatórios de auditoria semanal
-- (JSONB flexível — cada relatório tem a estrutura completa)
CREATE TABLE IF NOT EXISTS public.audit_reports (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_type     text NOT NULL DEFAULT 'weekly',
                  CHECK (report_type IN ('weekly', 'monthly', 'custom')),
  report_data     jsonb NOT NULL,  -- dados completos do relatório
  period_start    timestamptz,     -- início do período (7d, 30d, etc)
  period_end      timestamptz,     -- fim do período
  emailed         boolean NOT NULL DEFAULT false,
  emailed_at      timestamptz,
  email_error     text,           -- erro ao enviar (se falhar)
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,           -- admin que disparou (opcional, pode ser NULL se cron)
  metadata        jsonb           -- extras: runtime, versão, etc
);

-- Índices para queries comuns
CREATE INDEX IF NOT EXISTS idx_audit_reports_created 
  ON public.audit_reports(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_reports_type 
  ON public.audit_reports(report_type, created_at DESC);

-- RLS: apenas admins podem ver
ALTER TABLE public.audit_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_audit_reports" ON public.audit_reports;
CREATE POLICY "admin_all_audit_reports" ON public.audit_reports
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Comentários (documentação)
COMMENT ON TABLE public.audit_reports IS 
  'Relatórios de auditoria do sistema (semanal, mensal, custom). Armazena JSONB com métricas de banco + negócio + gargalos.';
COMMENT ON COLUMN public.audit_reports.report_data IS 
  'JSON com estrutura: { db: {slow_queries, top_tables, indexes_unread}, business: {os_created, conversion_rate, revenue}, gargalos: [...] }';
COMMENT ON COLUMN public.audit_reports.emailed IS 
  'true = email foi enviado com sucesso; false = pendente ou falhou';

-- Função para salvar relatório e disparar email
CREATE OR REPLACE FUNCTION public.save_and_send_audit_report(
  p_report_data jsonb,
  p_report_type text DEFAULT 'weekly',
  p_period_days integer DEFAULT 7
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_report_id uuid;
  v_period_start timestamptz;
BEGIN
  -- Calcular período
  v_period_start := NOW() - make_interval(days => p_period_days);
  
  -- Inserir relatório
  INSERT INTO public.audit_reports (report_type, report_data, period_start, period_end, created_by)
  VALUES (p_report_type, p_report_data, v_period_start, NOW(), auth.uid())
  RETURNING id INTO v_report_id;
  
  -- Disparar Edge Function (best-effort)
  BEGIN
    PERFORM net.http_post(
      url := current_setting('app.supabase_url') || '/functions/v1/send-weekly-audit',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || current_setting('app.supabase_service_key')
      ),
      body := jsonb_build_object(
        'report_id', v_report_id,
        'report_type', p_report_type,
        'report_data', p_report_data
      )
    );
    
    -- Marcar como enviado (assíncrono, pode falhar depois)
    UPDATE public.audit_reports 
    SET emailed = true, emailed_at = NOW() 
    WHERE id = v_report_id;
    
  EXCEPTION WHEN OTHERS THEN
    -- Log erro mas não falha
    UPDATE public.audit_reports 
    SET emailed = false, email_error = SQLERRM 
    WHERE id = v_report_id;
  END;
  
  RETURN v_report_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_and_send_audit_report(jsonb, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_and_send_audit_report(jsonb, text, integer) TO service_role;