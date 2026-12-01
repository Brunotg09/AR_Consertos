-- ============================================================
-- EXCLUIR CONVERSA + AUTO-LIMPEZA 7 DIAS
-- ============================================================

-- Função: parceiro/admin exclui a própria conversa
CREATE OR REPLACE FUNCTION public.delete_partner_chat_session(
  p_session_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.partner_chat_sessions%ROWTYPE;
BEGIN
  SELECT s.*
    INTO v_session
    FROM public.partner_chat_sessions AS s
   WHERE s.id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão não encontrada';
  END IF;

  -- Só o dono ou admin pode excluir
  IF NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1
       FROM public.partners AS p
       WHERE p.id = v_session.partner_id
         AND p.user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'Sem permissão para excluir esta conversa';
  END IF;

  -- Exclui mensagens
  DELETE FROM public.partner_chat_messages AS m
   WHERE m.session_id = p_session_id;
  
  -- Exclui sessão
  DELETE FROM public.partner_chat_sessions AS s
   WHERE s.id = p_session_id;

  RETURN true;
END;
$$;

-- ============================================================
-- AUTO-LIMPEZA: remove conversas encerradas há mais de 7 dias
-- ============================================================
CREATE OR REPLACE FUNCTION public.cleanup_old_partner_chats()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  DELETE FROM public.partner_chat_sessions
   WHERE status = 'encerrado'
     AND updated_at < now() - interval '7 days';

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  
  RETURN v_deleted;
END;
$$;

-- ============================================================
-- GRANTS
-- ============================================================
REVOKE ALL ON FUNCTION public.delete_partner_chat_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_partner_chat_session(uuid) TO authenticated;

-- A limpeza é global: não pode ser acionada por um parceiro autenticado.
REVOKE ALL ON FUNCTION public.cleanup_old_partner_chats() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_partner_chats() TO service_role;

-- ============================================================
-- OPCIONAL: pg_cron para rodar todo dia às 03:00
-- Descomente se quiser auto-limpeza automática
-- ============================================================
-- CREATE EXTENSION IF NOT EXISTS pg_cron;
-- SELECT cron.schedule(
--   'cleanup-partner-chats-daily',
--   '0 3 * * *',
--   'SELECT public.cleanup_old_partner_chats();'
-- );