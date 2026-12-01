-- ============================================================
-- MIGRATION: Agendamento - cron diário de lembretes
-- Data: 2026-10-25
--
-- Agenda uma chamada diária à rota /api/notifications/cron/schedule-reminders,
-- que roda sync_schedule_notifications() e dispara o Web Push.
-- Sem este job, os lembretes e o badge do sino continuam funcionando
-- (o layout sincroniza ao abrir o painel) — só o push fica preso a
-- alguém ter o painel aberto.
--
-- SETUP ÚNICO (rode uma vez no SQL Editor; o segredo nunca entra no git):
--
--   SELECT vault.create_secret('<NEXT_PUBLIC_SUPABASE_URL do .env>', 'cron_target_url');
--   SELECT vault.create_secret('<mesmo valor do CRON_SECRET da Vercel>', 'cron_secret');
--
--   O nome é único: rodar de novo dá erro de conflito (é só pular, já está lá).
--   Para trocar o valor depois:
--     SELECT vault.update_secret(id, '<novo valor>') FROM vault.secrets WHERE name = 'cron_secret';
--
-- Se os segredos não existirem, o job roda mas a cláusula WHERE abaixo
-- segura a chamada: nenhum HTTP sai, nenhum push errado acontece.
--
-- Idempotente - pode ser rodada no SQL Editor do Supabase.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Re-execução sem duplicar o job.
-- Observação: no SQL Editor do Supabase o papel `postgres` normalmente NÃO tem
-- DELETE direto em cron.job (permission denied / 42501). O caminho suportado é a
-- função cron.unschedule(); se até ela for negada, um NOTICE aparece e o job
-- novo é criado mesmo assim — nesse caso, rode este arquivo UMA única vez.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sync-schedule-reminders') THEN
    PERFORM cron.unschedule('sync-schedule-reminders');
    RAISE NOTICE 'job anterior removido';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'não deu para checar/remover o job anterior (%): seguindo mesmo assim', SQLERRM;
END $$;

-- 0 12 * * * em UTC = 09:00 em São Paulo (UTC-3, sem horário de verão desde 2019)
--
-- Observação: não existe função vault.decrypted_secret(); o valor descriptografado
-- mora na coluna `decrypted_secret` da view `vault.decrypted_secrets`.
SELECT cron.schedule(
  'sync-schedule-reminders',
  '0 12 * * *',
  $job$
    SELECT net.http_post(
      url := (SELECT decrypted_secret FROM vault.decrypted_secrets
              WHERE name = 'cron_target_url'),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets
                          WHERE name = 'cron_secret')
      ),
      body := jsonb_build_object('source', 'pg_cron')
    ) AS request_id
    -- Segurado enquanto os dois segredos não existirem: nenhum HTTP sai
    WHERE (SELECT count(*) FROM vault.decrypted_secrets
           WHERE name IN ('cron_target_url', 'cron_secret')
             AND decrypted_secret IS NOT NULL) = 2;
  $job$
);

-- Conferir depois:
--   SELECT jobid, schedule, command FROM cron.job WHERE jobname = 'sync-schedule-reminders';
--   SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5;
