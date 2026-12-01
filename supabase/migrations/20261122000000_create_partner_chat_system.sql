/*
 * Chat do Parceiro (IA + Admin) — tabelas isoladas do chat de cliente
 *
 * Guardrails aplicados (ver docs/superpowers/plans/2026-11-21-painel-parceiro-avancado.md):
 *   G1: partner_id referencia public.partners(id) — nunca profiles(id)
 *   G2: admin via public.is_admin() — nunca profiles.is_admin (coluna inexistente)
 *   G10: policies com USING + WITH CHECK
 */

CREATE TABLE IF NOT EXISTS public.partner_chat_sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  status     text NOT NULL DEFAULT 'bot'
             CHECK (status IN ('bot', 'aguardando_admin', 'com_admin', 'encerrado')),
  subject    text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.partner_chat_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid NOT NULL REFERENCES public.partner_chat_sessions(id) ON DELETE CASCADE,
  sender          text NOT NULL CHECK (sender IN ('partner', 'bot', 'admin')),
  content         text NOT NULL,
  read_by_admin   boolean NOT NULL DEFAULT false,
  read_by_partner boolean NOT NULL DEFAULT false,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_chat_sessions_partner
  ON public.partner_chat_sessions(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_chat_sessions_status
  ON public.partner_chat_sessions(status);
CREATE INDEX IF NOT EXISTS idx_partner_chat_sessions_updated
  ON public.partner_chat_sessions(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_chat_messages_session
  ON public.partner_chat_messages(session_id);
CREATE INDEX IF NOT EXISTS idx_partner_chat_messages_created
  ON public.partner_chat_messages(created_at DESC);

ALTER TABLE public.partner_chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partner_chat_messages ENABLE ROW LEVEL SECURITY;

-- Parceiro: apenas as próprias sessões (partner_id = partners.id do seu user_id)
DROP POLICY IF EXISTS "partner_own_sessions" ON public.partner_chat_sessions;
CREATE POLICY "partner_own_sessions" ON public.partner_chat_sessions
  FOR ALL
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  )
  WITH CHECK (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Parceiro: apenas mensagens das próprias sessões
DROP POLICY IF EXISTS "partner_own_messages" ON public.partner_chat_messages;
CREATE POLICY "partner_own_messages" ON public.partner_chat_messages
  FOR ALL
  USING (
    session_id IN (
      SELECT id FROM public.partner_chat_sessions
      WHERE partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
    )
  )
  WITH CHECK (
    session_id IN (
      SELECT id FROM public.partner_chat_sessions
      WHERE partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
    )
  );

-- Admin: acesso total
DROP POLICY IF EXISTS "admin_all_partner_chat_sessions" ON public.partner_chat_sessions;
CREATE POLICY "admin_all_partner_chat_sessions" ON public.partner_chat_sessions
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admin_all_partner_chat_messages" ON public.partner_chat_messages;
CREATE POLICY "admin_all_partner_chat_messages" ON public.partner_chat_messages
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Trigger: mantém updated_at da sessão ao inserir mensagem
CREATE OR REPLACE FUNCTION public.touch_partner_chat_session()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.partner_chat_sessions
     SET updated_at = now()
   WHERE id = NEW.session_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_partner_chat_message_touch_session ON public.partner_chat_messages;
CREATE TRIGGER on_partner_chat_message_touch_session
  AFTER INSERT ON public.partner_chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_partner_chat_session();

-- Timeout: sem movimento do admin por 15 min, a sessão volta para o bot
CREATE OR REPLACE FUNCTION public.check_partner_chat_timeout()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.partner_chat_sessions
     SET status = 'bot',
         updated_at = now()
   WHERE status = 'aguardando_admin'
     AND updated_at < now() - interval '15 minutes';
END;
$$;

REVOKE ALL ON FUNCTION public.check_partner_chat_timeout() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_partner_chat_timeout() TO service_role;
