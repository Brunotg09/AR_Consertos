/*
 * Ajustes finais do chat de parceiro (aplicar manualmente no SQL Editor).
 *
 *   1. Habilita o Realtime nas tabelas de chat de parceiro, para que as
 *      mensagens cheguem sem polling (admin <-> parceiro).
 *   2. Garante o limite diario de IA do plano Basico em 50/dia.
 *
 * Idempotente: pode ser executado mais de uma vez sem erro.
 */

-- ============================================================
-- 1. REALTIME
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public'
       AND tablename = 'partner_chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.partner_chat_messages;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public'
       AND tablename = 'partner_chat_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.partner_chat_sessions;
  END IF;
END;
$$;

-- ============================================================
-- 2. LIMITE DE IA DO PLANO BASICO (50/dia)
-- ============================================================
UPDATE public.partner_plans
   SET ai_daily_limit = 50
 WHERE slug = 'basico';
