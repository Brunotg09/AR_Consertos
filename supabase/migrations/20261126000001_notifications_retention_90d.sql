-- ============================================================
-- MIGRATION: Retenção de notificações - apaga após 90 dias
-- Data: 2026-11-26
--
-- `partner_notifications` (sino do parceiro) e
-- `schedule_notifications` (sino do admin - lembretes de
-- agendamento) nunca são removidas com o tempo: acumulam
-- indefinidamente. Esta rotina apaga o que tem mais de 90 dias:
--
--   - partner_notifications: linhas com created_at > 90 dias;
--   - schedule_notifications: linhas intocadas (updated_at) há
--     mais de 90 dias — o sync diário renova updated_at das
--     lembretes ativos, então só sobra resto órfão.
--
-- Idempotente - pode ser rodada no SQL Editor do Supabase.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE OR REPLACE FUNCTION public.cleanup_old_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer := 0;
  v_n integer;
BEGIN
  -- Só cron (service_role) ou postgres. Nunca cliente/parceiro.
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  DELETE FROM public.partner_notifications
   WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_deleted := v_deleted + v_n;

  DELETE FROM public.schedule_notifications
   WHERE updated_at < now() - interval '90 days';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_deleted := v_deleted + v_n;

  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_notifications() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_notifications() TO service_role;

-- Re-execução sem duplicar o job (mesmo padrão das outras migrations).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cleanup-notifications-90d') THEN
    PERFORM cron.unschedule('cleanup-notifications-90d');
    RAISE NOTICE 'job anterior removido';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'não deu para checar/remover o job anterior (%): seguindo mesmo assim', SQLERRM;
END $$;

-- Segunda e quinta às 03:30 UTC = 00:30 em São Paulo
-- (limpeza de 90 dias não precisa rodar todo dia — 2x/semana basta)
SELECT cron.schedule(
  'cleanup-notifications-90d',
  '30 3 * * 1,4',
  'SELECT public.cleanup_old_notifications();'
);

-- Conferir depois:
--   SELECT jobid, schedule, command FROM cron.job WHERE jobname = 'cleanup-notifications-90d';
--   SELECT public.cleanup_old_notifications();  -- roda na hora (via SQL Editor)
