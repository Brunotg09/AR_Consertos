/*
 * RPCs do Chat do Parceiro
 *
 * Guardrails:
 *   G8: identidade/role resolvidos no servidor (auth.uid() + public.is_admin()),
 *       NUNCA aceitos do body da request
 *   G1: partner_id = public.partners(id)
 */

-- ============================================================
-- 1. CRIAR SESSÃO (parceiro deriva o próprio partner_id)
-- ============================================================
CREATE OR REPLACE FUNCTION public.create_partner_chat_session(
  p_subject text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id  uuid;
  v_session_id  uuid;
BEGIN
  SELECT id INTO v_partner_id
    FROM public.partners
   WHERE user_id = auth.uid()
     AND active = true
   LIMIT 1;

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'Parceiro não encontrado ou inativo';
  END IF;

  INSERT INTO public.partner_chat_sessions (partner_id, status, subject)
  VALUES (v_partner_id, 'bot', p_subject)
  RETURNING id INTO v_session_id;

  RETURN v_session_id;
END;
$$;

-- ============================================================
-- 2. ENVIAR MENSAGEM
--    Regras:
--    - sender='partner': permitido se a sessão pertence ao partner do usuário logado
--    - sender='admin'/'bot': requer public.is_admin()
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
  v_session   public.partner_chat_sessions%ROWTYPE;
  v_is_admin  boolean;
  v_partner_id uuid;
  v_message_id uuid;
BEGIN
  IF p_content IS NULL OR btrim(p_content) = '' THEN
    RAISE EXCEPTION 'Mensagem vazia';
  END IF;

  SELECT * INTO v_session
    FROM public.partner_chat_sessions
   WHERE id = p_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão de chat não encontrada';
  END IF;

  v_is_admin := public.is_admin();

  -- Resolve partner_id do usuário logado (se houver)
  SELECT id INTO v_partner_id
    FROM public.partners
   WHERE user_id = auth.uid()
     AND active = true
   LIMIT 1;

  -- Validação por tipo de remetente
  IF p_sender = 'partner' THEN
    -- Parceiro só pode enviar se a sessão for do SEU partner
    IF v_partner_id IS NULL OR v_session.partner_id <> v_partner_id THEN
      RAISE EXCEPTION 'Sessão não pertence a este parceiro';
    END IF;
  ELSIF p_sender IN ('admin', 'bot') THEN
    -- Admin/bot só se for admin de verdade
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'Apenas administradores podem enviar como admin/bot';
    END IF;
  ELSE
    RAISE EXCEPTION 'Remetente inválido';
  END IF;

  INSERT INTO public.partner_chat_messages (session_id, sender, content)
  VALUES (p_session_id, p_sender, p_content)
  RETURNING id INTO v_message_id;

  -- Admin assumiu a conversa → avisa o parceiro
  IF p_sender = 'admin' AND v_session.status = 'aguardando_admin' THEN
    UPDATE public.partner_chat_sessions
       SET status = 'com_admin',
           updated_at = now()
     WHERE id = p_session_id;

    INSERT INTO public.partner_notifications
      (partner_id, type, title, message, data)
    VALUES
      (v_session.partner_id,
       'chat_admin_joined',
       'Administrador entrou no chat',
       'Um administrador respondeu sua mensagem no chat de suporte.',
       jsonb_build_object('session_id', p_session_id));
  END IF;

  RETURN v_message_id;
END;
$$;

-- ============================================================
-- 3. ESCALAR PARA SUPORTE HUMANO (botão "Falar com Admin")
-- ============================================================
CREATE OR REPLACE FUNCTION public.escalate_partner_chat_session(
  p_session_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.partner_chat_sessions
     SET status = 'aguardando_admin',
         updated_at = now()
   WHERE id = p_session_id
     AND status = 'bot'
     AND partner_id IN (
       SELECT id FROM public.partners WHERE user_id = auth.uid()
     );

  RETURN FOUND;
END;
$$;

-- ============================================================
-- 4. ADMIN: DEFINIR STATUS (devolver para bot / encerrar)
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_set_partner_chat_status(
  p_session_id uuid,
  p_status     text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Somente administradores podem alterar o status do chat';
  END IF;

  IF p_status NOT IN ('bot', 'aguardando_admin', 'com_admin', 'encerrado') THEN
    RAISE EXCEPTION 'Status inválido';
  END IF;

  UPDATE public.partner_chat_sessions
     SET status = p_status,
         updated_at = now()
   WHERE id = p_session_id
  RETURNING partner_id INTO v_partner_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sessão não encontrada';
  END IF;

  IF p_status = 'encerrado' THEN
    INSERT INTO public.partner_notifications
      (partner_id, type, title, message, data)
    VALUES
      (v_partner_id,
       'chat_admin_closed',
       'Chat encerrado',
       'O atendimento foi encerrado pelo administrador.',
       jsonb_build_object('session_id', p_session_id));
  END IF;

  RETURN true;
END;
$$;

-- ============================================================
-- 5. LISTAR SESSÕES (parceiro: as suas; admin: todas)
--    LANGUAGE sql evita conflito entre a coluna de saída "id" e
--    variáveis PL/pgSQL ("column reference id is ambiguous").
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
-- 6. LISTAR MENSAGENS (com verificação de acesso)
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
-- 7. MARCAR COMO LIDO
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

REVOKE ALL ON FUNCTION public.create_partner_chat_session(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.send_partner_chat_message(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.escalate_partner_chat_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_partner_chat_status(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_partner_chat_sessions() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_partner_chat_messages(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_partner_chat_read(uuid, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_partner_chat_session(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_partner_chat_message(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.escalate_partner_chat_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_partner_chat_status(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_partner_chat_sessions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_partner_chat_messages(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_partner_chat_read(uuid, text) TO authenticated;
