/*
 * Hotfix das RPCs do chat do parceiro.
 *
 * Correções:
 *   1. Elimina "column reference id is ambiguous" ao reescrever as
 *      funções de leitura como LANGUAGE sql (sem variáveis PL/pgSQL).
 *   2. Valida posse das sessões e mensagens no próprio SQL.
 *   3. Faz a quota de IA derivar o limite do plano no banco, ignorando
 *      qualquer p_limit enviado pelo cliente.
 *   4. Restringe funções de manutenção global a service_role.
 *
 * Compatível com bancos que já aplicaram 20261122000001..003.
 */

-- ============================================================
-- 1. LISTAR SESSÕES
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_partner_chat_sessions()
RETURNS TABLE (
  id                 uuid,
  partner_id         uuid,
  partner_name       text,
  status             text,
  subject            text,
  last_message       text,
  last_message_at    timestamptz,
  unread_for_partner bigint,
  unread_for_admin   bigint,
  created_at         timestamptz,
  updated_at         timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    s.id,
    s.partner_id,
    p.full_name,
    s.status,
    s.subject,
    m.content,
    m.created_at AS last_message_at,
    (
      SELECT count(*)
      FROM public.partner_chat_messages AS x
      WHERE x.session_id = s.id
        AND x.sender IN ('admin', 'bot')
        AND NOT x.read_by_partner
    ) AS unread_for_partner,
    (
      SELECT count(*)
      FROM public.partner_chat_messages AS x
      WHERE x.session_id = s.id
        AND x.sender = 'partner'
        AND NOT x.read_by_admin
    ) AS unread_for_admin,
    s.created_at,
    s.updated_at
  FROM public.partner_chat_sessions AS s
  INNER JOIN public.partners AS p ON p.id = s.partner_id
  LEFT JOIN LATERAL (
    SELECT mc.content, mc.created_at
    FROM public.partner_chat_messages AS mc
    WHERE mc.session_id = s.id
    ORDER BY mc.created_at DESC
    LIMIT 1
  ) AS m ON true
  WHERE public.is_admin()
     OR EXISTS (
       SELECT 1
       FROM public.partners AS own_partner
       WHERE own_partner.id = s.partner_id
         AND own_partner.user_id = auth.uid()
     )
  ORDER BY s.updated_at DESC;
$$;

-- ============================================================
-- 2. LISTAR MENSAGENS
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_partner_chat_messages(
  p_session_id uuid
)
RETURNS TABLE (
  id               uuid,
  sender           text,
  content          text,
  read_by_admin    boolean,
  read_by_partner  boolean,
  created_at       timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    m.id,
    m.sender,
    m.content,
    m.read_by_admin,
    m.read_by_partner,
    m.created_at
  FROM public.partner_chat_messages AS m
  WHERE m.session_id = p_session_id
    AND (
      public.is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.partner_chat_sessions AS s
        INNER JOIN public.partners AS p ON p.id = s.partner_id
        WHERE s.id = m.session_id
          AND p.user_id = auth.uid()
      )
    )
  ORDER BY m.created_at ASC;
$$;

-- ============================================================
-- 3. MARCAR COMO LIDO
-- ============================================================
CREATE OR REPLACE FUNCTION public.mark_partner_chat_read(
  p_session_id uuid,
  p_reader     text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.partner_chat_sessions%ROWTYPE;
BEGIN
  IF p_reader NOT IN ('partner', 'admin') THEN
    RAISE EXCEPTION 'Leitor inválido';
  END IF;

  SELECT s.*
    INTO v_session
    FROM public.partner_chat_sessions AS s
   WHERE s.id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão não encontrada';
  END IF;

  IF NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1
       FROM public.partners AS p
       WHERE p.id = v_session.partner_id
         AND p.user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'Sessão não pertence a este parceiro';
  END IF;

  IF p_reader = 'admin' THEN
    UPDATE public.partner_chat_messages AS m
       SET read_by_admin = true
     WHERE m.session_id = p_session_id
       AND m.sender = 'partner'
       AND NOT m.read_by_admin;
  ELSE
    UPDATE public.partner_chat_messages AS m
       SET read_by_partner = true
     WHERE m.session_id = p_session_id
       AND m.sender IN ('admin', 'bot')
       AND NOT m.read_by_partner;
  END IF;

  RETURN true;
END;
$$;

-- ============================================================
-- 3.1 ENVIAR MENSAGEM
--     - parceiro: somente em sessão própria e não encerrada
--     - admin: assume a conversa e notifica o parceiro
-- ============================================================
CREATE OR REPLACE FUNCTION public.send_partner_chat_message(
  p_session_id uuid,
  p_sender     text,
  p_content    text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session    public.partner_chat_sessions%ROWTYPE;
  v_partner_id uuid;
  v_message_id uuid;
  v_previous_status text;
BEGIN
  IF p_content IS NULL OR btrim(p_content) = '' THEN
    RAISE EXCEPTION 'Mensagem vazia';
  END IF;

  IF length(p_content) > 4000 THEN
    RAISE EXCEPTION 'Mensagem muito longa (máximo 4000 caracteres)';
  END IF;

  SELECT s.*
    INTO v_session
    FROM public.partner_chat_sessions AS s
   WHERE s.id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão de chat não encontrada';
  END IF;

  IF p_sender = 'partner' THEN
    SELECT p.id
      INTO v_partner_id
      FROM public.partners AS p
     WHERE p.user_id = auth.uid()
       AND p.active = true
     LIMIT 1;

    IF v_partner_id IS NULL OR v_session.partner_id <> v_partner_id THEN
      RAISE EXCEPTION 'Sessão não pertence a este parceiro';
    END IF;

    IF v_session.status = 'encerrado' THEN
      RAISE EXCEPTION 'Esta conversa foi encerrada';
    END IF;
  ELSIF p_sender = 'admin' THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Apenas administradores podem enviar como admin';
    END IF;
  ELSE
    RAISE EXCEPTION 'Remetente inválido';
  END IF;

  INSERT INTO public.partner_chat_messages AS m (
    session_id,
    sender,
    content
  )
  VALUES (
    p_session_id,
    p_sender,
    p_content
  )
  RETURNING m.id INTO v_message_id;

  IF p_sender = 'admin' THEN
    v_previous_status := v_session.status;

    UPDATE public.partner_chat_sessions AS s
       SET status = 'com_admin',
           updated_at = now()
     WHERE s.id = p_session_id;

    IF v_previous_status <> 'com_admin' THEN
      INSERT INTO public.partner_notifications (
        partner_id,
        type,
        title,
        message,
        data
      )
      VALUES (
        v_session.partner_id,
        'chat_admin_joined',
        'Administrador entrou no chat',
        'Um administrador respondeu sua mensagem no chat de suporte.',
        jsonb_build_object('session_id', p_session_id)
      );
    END IF;
  END IF;

  RETURN v_message_id;
END;
$$;

-- ============================================================
-- 4. EXCLUIR CONVERSA
-- ============================================================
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

  IF NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1
       FROM public.partners AS p
       WHERE p.id = v_session.partner_id
         AND p.user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'Sem permissão para excluir esta conversa';
  END IF;

  DELETE FROM public.partner_chat_messages AS m
   WHERE m.session_id = p_session_id;

  DELETE FROM public.partner_chat_sessions AS s
   WHERE s.id = p_session_id;

  RETURN true;
END;
$$;

-- ============================================================
-- 5. LIMPEZA DE CONVERSAS ENCERRADAS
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
  DELETE FROM public.partner_chat_sessions AS s
   WHERE s.status = 'encerrado'
     AND s.updated_at < now() - interval '7 days';

  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN v_deleted;
END;
$$;

-- ============================================================
-- 6. TIMEOUT DE ATENDIMENTO
-- ============================================================
CREATE OR REPLACE FUNCTION public.check_partner_chat_timeout()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.partner_chat_sessions AS s
     SET status = 'bot',
         updated_at = now()
   WHERE s.status = 'aguardando_admin'
     AND s.updated_at < now() - interval '15 minutes';
END;
$$;

-- ============================================================
-- 7. QUOTA DE IA — LIMITE SEMPRE DERIVADO DO PLANO NO BANCO
-- ============================================================
CREATE OR REPLACE FUNCTION public.consume_partner_ai_quota(
  p_limit integer DEFAULT 5
)
RETURNS TABLE (
  allowed     boolean,
  used        integer,
  limit_value integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id uuid;
  v_limit      integer := 5;
  v_used       integer := 0;
  v_today      date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT p.id
    INTO v_partner_id
    FROM public.partners AS p
   WHERE p.user_id = auth.uid()
     AND p.active = true
   LIMIT 1;

  IF v_partner_id IS NULL THEN
    RETURN QUERY SELECT false, 0, v_limit;
    RETURN;
  END IF;

  SELECT pp.ai_daily_limit
    INTO v_limit
    FROM public.partner_subscriptions AS ps
    INNER JOIN public.partner_plans AS pp ON pp.id = ps.plan_id
   WHERE ps.partner_id = v_partner_id
     AND ps.status = 'active'
   ORDER BY ps.created_at DESC
   LIMIT 1;

  v_limit := COALESCE(v_limit, 5);

  INSERT INTO public.partner_ai_usage (
    partner_id,
    usage_date,
    gemini_calls
  )
  VALUES (v_partner_id, v_today, 0)
  ON CONFLICT (partner_id, usage_date) DO NOTHING;

  SELECT u.gemini_calls
    INTO v_used
    FROM public.partner_ai_usage AS u
   WHERE u.partner_id = v_partner_id
     AND u.usage_date = v_today
   FOR UPDATE;

  v_used := COALESCE(v_used, 0);

  IF v_limit >= 0 AND v_used >= v_limit THEN
    RETURN QUERY SELECT false, v_used, v_limit;
    RETURN;
  END IF;

  UPDATE public.partner_ai_usage AS u
     SET gemini_calls = u.gemini_calls + 1,
         updated_at = now()
   WHERE u.partner_id = v_partner_id
     AND u.usage_date = v_today;

  RETURN QUERY SELECT true, v_used + 1, v_limit;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_partner_ai_usage(
  p_limit integer DEFAULT 5
)
RETURNS TABLE (
  used        integer,
  limit_value integer,
  remaining   integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id uuid;
  v_limit      integer := 5;
  v_used       integer := 0;
  v_today      date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT p.id
    INTO v_partner_id
    FROM public.partners AS p
   WHERE p.user_id = auth.uid()
     AND p.active = true
   LIMIT 1;

  IF v_partner_id IS NULL THEN
    RETURN QUERY SELECT 0, v_limit, 0;
    RETURN;
  END IF;

  SELECT pp.ai_daily_limit
    INTO v_limit
    FROM public.partner_subscriptions AS ps
    INNER JOIN public.partner_plans AS pp ON pp.id = ps.plan_id
   WHERE ps.partner_id = v_partner_id
     AND ps.status = 'active'
   ORDER BY ps.created_at DESC
   LIMIT 1;

  v_limit := COALESCE(v_limit, 5);

  SELECT COALESCE(u.gemini_calls, 0)
    INTO v_used
    FROM public.partner_ai_usage AS u
   WHERE u.partner_id = v_partner_id
     AND u.usage_date = v_today;

  v_used := COALESCE(v_used, 0);

  RETURN QUERY
  SELECT
    v_used,
    v_limit,
    CASE WHEN v_limit < 0 THEN -1 ELSE GREATEST(v_limit - v_used, 0) END;
END;
$$;

-- ============================================================
-- 8. PERMISSÕES
-- ============================================================
REVOKE ALL ON FUNCTION public.get_partner_chat_sessions() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_partner_chat_messages(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_partner_chat_read(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_partner_chat_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.consume_partner_ai_quota(integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_partner_ai_usage(integer) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_partner_chat_sessions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_partner_chat_messages(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_partner_chat_read(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_partner_chat_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.consume_partner_ai_quota(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_partner_ai_usage(integer) TO authenticated;

-- Funções de manutenção global: somente service_role/cron.
REVOKE ALL ON FUNCTION public.cleanup_old_partner_chats() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_partner_chat_timeout() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_old_partner_chats() TO service_role;
GRANT EXECUTE ON FUNCTION public.check_partner_chat_timeout() TO service_role;
