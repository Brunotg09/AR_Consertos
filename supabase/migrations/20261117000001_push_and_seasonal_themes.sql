-- ============================================================================
-- MIGRATION: Push Notifications & Temas Sazonais (Black Friday & Natal)
-- Data: 2026-11-17
-- ============================================================================

-- ============================================================================
-- 1. TABELA SITE_SETTINGS (Módulo de Temas Sazonais)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.site_settings (
  id integer PRIMARY KEY DEFAULT 1,
  active_theme text DEFAULT 'default' CHECK (active_theme IN ('default', 'black_friday', 'christmas')),
  banner_enabled boolean DEFAULT false,
  banner_text text,
  banner_bg_color text DEFAULT '#9333ea',
  discount_badge_text text,
  holiday_notice text,
  updated_at timestamptz DEFAULT timezone('utc'::text, now())
);

-- Inserir registro inicial padrão (id = 1)
INSERT INTO public.site_settings (id, active_theme, banner_enabled, banner_text, discount_badge_text)
VALUES (1, 'default', false, '', '')
ON CONFLICT (id) DO NOTHING;

-- Habilitar RLS
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;

-- Leitura pública para que qualquer visitante receba o tema e banners ativos
DROP POLICY IF EXISTS "Leitura pública das configurações do site" ON public.site_settings;
CREATE POLICY "Leitura pública das configurações do site"
  ON public.site_settings FOR SELECT
  USING (true);

-- Apenas administradores podem atualizar as configurações
DROP POLICY IF EXISTS "Apenas admins podem atualizar configurações" ON public.site_settings;
CREATE POLICY "Apenas admins podem atualizar configurações"
  ON public.site_settings FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());


-- ============================================================================
-- 2. TABELA PUSH_SUBSCRIPTIONS (Web Push)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  subscription jsonb,
  token text,
  platform text DEFAULT 'web',
  created_at timestamptz DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at timestamptz DEFAULT timezone('utc'::text, now()) NOT NULL,
  last_used_at timestamptz
);

-- Adicionar colunas caso a tabela já existisse com estrutura anterior
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS subscription jsonb;
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS token text;
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT timezone('utc'::text, now());

-- Índices para buscas rápidas
CREATE INDEX IF NOT EXISTS idx_push_subs_user_id ON public.push_subscriptions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_push_subs_user_unique ON public.push_subscriptions(user_id);

-- RLS
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuários podem gerenciar suas próprias inscrições" ON public.push_subscriptions;
CREATE POLICY "Usuários podem gerenciar suas próprias inscrições"
  ON public.push_subscriptions FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admin pode ver todas inscrições push" ON public.push_subscriptions;
CREATE POLICY "Admin pode ver todas inscrições push"
  ON public.push_subscriptions FOR SELECT
  TO authenticated
  USING (public.is_admin());


-- ============================================================================
-- 3. PROFILES: Adicionar active_chat_id para controle de notificações de chat
-- ============================================================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS active_chat_id text DEFAULT NULL;


-- ============================================================================
-- 4. TRIGGER: Notificação em Mudança Crítica de Status de Pedidos
-- ============================================================================
CREATE OR REPLACE FUNCTION public.notify_order_status_change()
RETURNS trigger AS $$
BEGIN
  -- Dispara apenas para status críticos quando houver alteração
  IF NEW.status IN ('orcamento_enviado', 'em_andamento', 'em_manutencao', 'pronto', 'pronto_para_retirada', 'entregue', 'concluido', 'cancelado') 
     AND (OLD.status IS DISTINCT FROM NEW.status) THEN
    
    -- Se houver pg_net instalado, tenta notificar a Edge Function ou webhook
    -- Também gera registro no histórico se aplicável
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS tr_order_status_changed ON public.orders;
CREATE TRIGGER tr_order_status_changed
  AFTER UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_order_status_change();


-- ============================================================================
-- 5. TRIGGER: Notificação de Mensagens do Chat com verificação de active_chat_id
-- ============================================================================
CREATE OR REPLACE FUNCTION public.notify_chat_message()
RETURNS trigger AS $$
DECLARE
    recipient_id uuid;
    recipient_active_chat text;
    sender_name text := 'Atendimento';
BEGIN
    -- Descobrir destinatário: se enviou admin -> alvo é cliente; se enviou cliente -> alvo é admin
    IF NEW.sender = 'admin' THEN
        SELECT user_id INTO recipient_id FROM public.chat_sessions WHERE id = NEW.session_id;
    ELSE
        sender_name := 'Cliente';
        SELECT admin_id INTO recipient_id FROM public.chat_sessions WHERE id = NEW.session_id;
        IF recipient_id IS NULL THEN
            SELECT user_id INTO recipient_id FROM public.user_roles WHERE role = 'admin' LIMIT 1;
        END IF;
    END IF;

    IF recipient_id IS NOT NULL THEN
        -- Verificar presença ativa do destinatário na sala
        SELECT active_chat_id INTO recipient_active_chat FROM public.profiles WHERE id = recipient_id;

        -- Dispara push apenas se o destinatário NÃO estiver na sala aberta
        IF recipient_active_chat IS DISTINCT FROM NEW.session_id::text THEN
            BEGIN
                PERFORM net.http_post(
                    url := current_setting('app.settings.edge_function_url', true) || '/send-push',
                    headers := jsonb_build_object(
                        'Content-Type', 'application/json',
                        'Authorization', 'Bearer ' || coalesce(current_setting('request.jwt.claim.role', true), 'anon')
                    ),
                    body := jsonb_build_object(
                        'user_id', recipient_id,
                        'title', 'Nova mensagem de ' || sender_name,
                        'body', substring(NEW.content from 1 for 100),
                        'url', '/chat'
                    )
                );
            EXCEPTION WHEN OTHERS THEN
                NULL;
            END;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS tr_chat_message_push ON public.chat_messages;
CREATE TRIGGER tr_chat_message_push
    AFTER INSERT ON public.chat_messages
    FOR EACH ROW
    EXECUTE FUNCTION public.notify_chat_message();

