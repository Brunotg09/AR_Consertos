-- ============================================================
-- MIGRATION: Agendamento pg_cron da Auditoria Semanal
-- Data: 2026-11-25
-- Rode APÓS aplicar as migrations anteriores e deploy da Edge Function
-- ============================================================

-- 1. Habilitar extensões necessárias (net NÃO disponível no Supabase)
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- 2. Verificar se pg_stat_statements está ativo
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements') THEN
    RAISE NOTICE 'AVISO: pg_stat_statements NÃO está habilitado. 
      Vá no Supabase Dashboard > Database > Extensions e ative "pg_stat_statements".
      A auditoria funcionará mas sem métricas de queries lentas.';
  ELSE
    RAISE NOTICE 'pg_stat_statements está ativo ✓';
  END IF;
END $$;

-- 3. Configurar pg_cron para rodar toda segunda às 09:00 BRT
-- pg_cron usa UTC. 09:00 BRT = 12:00 UTC (horário padrão) / 11:00 UTC (horário verão)
-- Usamos 12:00 UTC = 09:00 BRT (horário padrão)
SELECT cron.schedule(
  'weekly-audit',
  '0 12 * * 1',  -- 12:00 UTC = 09:00 BRT
  $$
  SELECT public.run_weekly_audit();
  $$
);

-- 4. Job separado para enviar emails pendentes (roda 15 min depois)
-- Isso evita depender de net.http_post (não disponível no Supabase)
SELECT cron.schedule(
  'weekly-audit-send-emails',
  '15 12 * * 1',  -- 12:15 UTC = 09:15 BRT
  $$
  SELECT public.send_pending_audit_emails();
  $$
);

-- 5. Verificar jobs criados
SELECT jobid, schedule, command, active, jobname
FROM cron.job
WHERE jobname IN ('weekly-audit', 'weekly-audit-send-emails');

-- 6. Testar execução manual (rode isso no SQL Editor para testar AGORA):
-- SELECT public.run_weekly_audit();
-- SELECT public.send_pending_audit_emails();

-- 7. Para ver logs do cron:
-- SELECT * FROM cron.job_run_details 
-- WHERE jobid IN (SELECT jobid FROM cron.job WHERE jobname IN ('weekly-audit', 'weekly-audit-send-emails'))
-- ORDER BY start_time DESC LIMIT 10;

-- 8. Para desativar/reativar:
-- SELECT cron.unschedule('weekly-audit');
-- SELECT cron.unschedule('weekly-audit-send-emails');
-- SELECT cron.schedule('weekly-audit', '0 12 * * 1', 'SELECT public.run_weekly_audit();');
-- SELECT cron.schedule('weekly-audit-send-emails', '15 12 * * 1', 'SELECT public.send_pending_audit_emails();');

-- 9. Configurações de ambiente necessárias no Supabase Dashboard > Edge Functions:
/*
RESEND_API_KEY = re_xxxxxxxxxxxx
SUPABASE_URL = https://xxx.supabase.co
SUPABASE_SERVICE_ROLE_KEY = eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
AUDIT_EMAIL_TO = admin@arconserto.com
SUPABASE_PROJECT_REF = xxx
*/

-- 10. Deploy das Edge Functions:
/*
supabase functions deploy send-weekly-audit
supabase functions deploy send-pending-audits  -- nova função para envio batch
*/

-- 11. Variáveis de ambiente para as funções (no Supabase Dashboard ou via CLI):
/*
supabase secrets set RESEND_API_KEY=re_xxx
supabase secrets set AUDIT_EMAIL_TO=admin@arconserto.com
supabase secrets set SUPABASE_PROJECT_REF=seu-project-ref
*/

-- 12. Teste completo após deploy:
/*
-- 1. Rode auditoria manualmente:
SELECT public.run_weekly_audit();

-- 2. Verifique se criou o relatório:
SELECT id, report_type, emailed, created_at, 
       report_data->'business' as business,
       report_data->'gargalos' as gargalos
FROM audit_reports 
ORDER BY created_at DESC LIMIT 1;

-- 3. Rode envio manualmente:
SELECT public.send_pending_audit_emails();

-- 4. Verifique se recebeu o email
*/