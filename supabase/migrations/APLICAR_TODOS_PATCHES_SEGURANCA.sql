-- ============================================================================
-- AR CONSERTOS — MASTER MIGRATION DE SEGURANÇA (CONSOLIDADA)
-- Data: 07/11/2026
--
-- Reúne todos os patches pendentes e novas correções de segurança em um só script:
--   Parte 1: Hardening de autenticação is_admin(), chat e bloqueio de payment_status
--   Parte 2: Guards de autorização em RPCs financeiras (apply_so_payment, etc.)
--   Parte 3: Proteção de RPCs de estoque (managed_decrement_stock, etc.)
--   Parte 4: Trava contra bypass de 2FA em profiles
--   Parte 5: Preço autoritativo em order_items (fecha fraude de R$ 1,00 em dinheiro)
--   Parte 6: Trava de DELETE e proteção de colunas sensíveis em orders
--   Parte 7: Proteção de perfil, avaliação e status em partners
--
-- Totalmente IDEMPOTENTE: seguro para rodar múltiplas vezes no SQL Editor do Supabase.
-- ============================================================================

-- ============================================================================
-- PARTE 1: is_admin(), user_roles e RLS do Chat
-- ============================================================================

-- 1) Garante que os admins oficiais possuem registro em user_roles
INSERT INTO public.user_roles (user_id, role)
SELECT up.id, 'admin'::public.user_role_type
FROM public.user_private up
WHERE up.email IN ('bruno2004antoniotg@gmail.com', 'anthony.rudyson@gmail.com')
ON CONFLICT (user_id, role) DO NOTHING;

-- 2) Recria is_admin() consultando ESTRITAMENTE user_roles (remove backdoor de email)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid()
      AND role = 'admin'
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, anon, service_role;

-- 3) Leitura do próprio papel em user_roles
DROP POLICY IF EXISTS "select_own_user_roles" ON public.user_roles;
CREATE POLICY "select_own_user_roles" ON public.user_roles FOR SELECT
  TO authenticated USING (user_id = auth.uid());

-- 4) RLS do chat restrito a is_admin() real
DROP POLICY IF EXISTS "admin_sessions_all" ON public.chat_sessions;
CREATE POLICY "admin_sessions_all" ON public.chat_sessions FOR ALL
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admin_messages_all" ON public.chat_messages;
CREATE POLICY "admin_messages_all" ON public.chat_messages FOR ALL
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 5) Bloquear alteração direta de payment_status em order_items por clientes
CREATE OR REPLACE FUNCTION public.block_order_items_payment_status()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     AND COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'payment_status só pode ser alterado pelo sistema';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_order_items_payment_status ON public.order_items;
CREATE TRIGGER trg_block_order_items_payment_status
  BEFORE UPDATE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.block_order_items_payment_status();


-- ============================================================================
-- PARTE 2: Guards de Autorização em RPCs Financeiras
-- ============================================================================

CREATE OR REPLACE FUNCTION public.apply_so_payment(
  p_service_order_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_mp_payment_id text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_new_paid numeric;
  v_new_remaining numeric;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'apply_so_payment: não autorizado';
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  IF p_mp_payment_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.payment_history
    WHERE mp_payment_id = p_mp_payment_id AND status = 'approved'
  ) THEN
    RETURN true;
  END IF;

  INSERT INTO public.payment_history (service_order_id, amount, payment_method, mp_payment_id, status, paid_at)
  VALUES (p_service_order_id, p_amount, p_payment_method, p_mp_payment_id, 'approved', now());

  v_new_paid := COALESCE(v_so.amount_paid, 0) + p_amount;
  v_new_remaining := GREATEST(COALESCE(v_so.total, 0) - v_new_paid, 0);

  UPDATE public.service_orders SET
    amount_paid = v_new_paid,
    remaining_amount = v_new_remaining,
    payment_method = p_payment_method,
    payment_status = CASE WHEN v_new_remaining <= 0 THEN 'paid' ELSE 'partial' END,
    mp_payment_ids = CASE
      WHEN p_mp_payment_id IS NULL THEN mp_payment_ids
      ELSE COALESCE(mp_payment_ids, '{}') || p_mp_payment_id
    END,
    paid_at = CASE WHEN v_new_remaining <= 0 THEN now() ELSE paid_at END,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_so_payment(
  p_service_order_id uuid,
  p_amount numeric,
  p_method text,
  p_note text DEFAULT NULL
) RETURNS boolean AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_new_amount_paid numeric;
  v_new_payment_status text;
  v_payment_entry jsonb;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'register_so_payment: não autorizado';
  END IF;

  SELECT * INTO v_so FROM service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor do pagamento deve ser maior que zero';
  END IF;

  v_payment_entry := jsonb_build_object(
    'date', now()::text,
    'amount', p_amount,
    'method', p_method,
    'note', p_note
  );

  v_new_amount_paid := COALESCE(v_so.amount_paid, 0) + p_amount;

  IF v_new_amount_paid >= COALESCE(v_so.total, 0) AND COALESCE(v_so.total, 0) > 0 THEN
    v_new_payment_status := 'pago';
    v_new_amount_paid := COALESCE(v_so.total, 0);
  ELSIF v_new_amount_paid > 0 THEN
    v_new_payment_status := 'pago_parcial';
  ELSE
    v_new_payment_status := 'pendente';
  END IF;

  UPDATE service_orders
  SET
    amount_paid = v_new_amount_paid,
    payment_status = v_new_payment_status,
    payment_method = p_method,
    payments = COALESCE(payments, '[]'::jsonb) || v_payment_entry,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.create_subscription_service_order(
  p_subscription_id uuid,
  p_partner_id uuid,
  p_client_user_id uuid,
  p_client_name text,
  p_client_cpf text DEFAULT NULL,
  p_client_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_scheduled_date timestamptz DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  v_so_id uuid;
  v_address text;
  v_sched timestamptz;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'create_subscription_service_order: não autorizado';
  END IF;

  v_address := COALESCE(p_address, 'Endereço não informado');
  v_sched := COALESCE(p_scheduled_date, now());

  INSERT INTO service_orders (
    subscription_id, partner_id, client_name, client_cpf,
    client_phone, address, scheduled_date, status
  ) VALUES (
    p_subscription_id, p_partner_id, p_client_name, p_client_cpf,
    p_client_phone, v_address, v_sched,
    'assigned_partner'
  ) RETURNING id INTO v_so_id;

  RETURN v_so_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.get_partner_earnings(
  p_partner_id uuid,
  p_start_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL
)
RETURNS TABLE (
  service_date timestamptz,
  service_name text,
  total_value numeric,
  commission_percentage numeric,
  partner_earnings numeric,
  payment_status text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM public.partners p WHERE p.id = p_partner_id AND p.user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'get_partner_earnings: não autorizado';
  END IF;

  RETURN QUERY
  SELECT
    so.completed_at,
    COALESCE(so.category, 'Serviço'),
    so.total,
    so.commission_percentage,
    so.partner_value,
    so.payment_status
  FROM public.service_orders so
  WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
    AND so.status = 'completed'
    AND (p_start_date IS NULL OR so.completed_at::date >= p_start_date)
    AND (p_end_date IS NULL OR so.completed_at::date <= p_end_date)
  ORDER BY so.completed_at DESC;
END;
$$;


-- ============================================================================
-- PARTE 3: Proteção de Estoque (managed_decrement_stock / managed_increment_stock)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.managed_decrement_stock(product_id integer, qty integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stock integer;
  v_new_stock integer;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'managed_decrement_stock: não autorizado';
  END IF;

  IF qty <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Quantidade deve ser maior que zero');
  END IF;

  SELECT stock INTO v_stock 
  FROM public.products 
  WHERE id = product_id 
  FOR UPDATE;
  
  IF v_stock IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Produto não encontrado');
  END IF;
  
  IF v_stock < qty THEN
    RETURN jsonb_build_object('success', false, 'error', 'Estoque insuficiente', 'stock', v_stock);
  END IF;
  
  v_new_stock := v_stock - qty;
  
  UPDATE public.products 
  SET stock = v_new_stock,
      active = CASE WHEN v_new_stock <= 0 THEN false ELSE active END
  WHERE id = product_id;
  
  RETURN jsonb_build_object('success', true, 'stock', v_new_stock);
END;
$$;

CREATE OR REPLACE FUNCTION public.managed_increment_stock(product_id integer, qty integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stock integer;
  v_new_stock integer;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'managed_increment_stock: não autorizado';
  END IF;

  IF qty <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Quantidade deve ser maior que zero');
  END IF;

  SELECT stock INTO v_stock 
  FROM public.products 
  WHERE id = product_id 
  FOR UPDATE;
  
  IF v_stock IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Produto não encontrado');
  END IF;
  
  v_new_stock := v_stock + qty;
  
  UPDATE public.products 
  SET stock = v_new_stock,
      active = CASE WHEN v_new_stock > 0 THEN true ELSE active END
  WHERE id = product_id;
  
  RETURN jsonb_build_object('success', true, 'stock', v_new_stock);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.managed_decrement_stock(integer, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.managed_increment_stock(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.managed_decrement_stock(integer, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.managed_increment_stock(integer, integer) TO authenticated, service_role;


-- ============================================================================
-- PARTE 4: Trava contra Bypass de 2FA em profiles
-- ============================================================================

CREATE OR REPLACE FUNCTION public.block_direct_2fa_profile_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (NEW.two_fa_verified_at IS DISTINCT FROM OLD.two_fa_verified_at
      OR NEW.email_2fa_enabled IS DISTINCT FROM OLD.email_2fa_enabled)
     AND COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Alterações de segurança 2FA só podem ser executadas pelo serviço autenticado';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_direct_2fa_profile_change ON public.profiles;
CREATE TRIGGER trg_block_direct_2fa_profile_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.block_direct_2fa_profile_change();


-- ============================================================================
-- PARTE 5: Preço Autoritativo em order_items (Fecha fraude de R$ 1,00)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_authoritative_order_item_price()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_real_price numeric;
BEGIN
  IF NEW.item_type = 'produto' THEN
    SELECT price INTO v_real_price
    FROM public.products
    WHERE id = NEW.item_id::integer;

    IF v_real_price IS NOT NULL THEN
      NEW.price := v_real_price;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_order_item_price ON public.order_items;
CREATE TRIGGER trg_enforce_order_item_price
  BEFORE INSERT OR UPDATE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.enforce_authoritative_order_item_price();


-- ============================================================================
-- PARTE 6: Trava de DELETE e Proteção de Colunas em orders
-- ============================================================================

DROP POLICY IF EXISTS "delete_own_orders" ON public.orders;
DROP POLICY IF EXISTS "delete_orders_admin_or_own" ON public.orders;
DROP POLICY IF EXISTS "admin_delete_orders" ON public.orders;

CREATE POLICY "admin_delete_orders" ON public.orders FOR DELETE
  TO authenticated USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.block_sensitive_order_updates()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'user_id do pedido não pode ser alterado';
    END IF;

    IF NEW.mp_payment_id IS DISTINCT FROM OLD.mp_payment_id THEN
      RAISE EXCEPTION 'mp_payment_id só pode ser atualizado pelo gateway de pagamento';
    END IF;

    IF NEW.partner_id IS DISTINCT FROM OLD.partner_id THEN
      RAISE EXCEPTION 'partner_id só pode ser alterado pela administração';
    END IF;

    IF NEW.total IS DISTINCT FROM OLD.total THEN
      RAISE EXCEPTION 'total do pedido só pode ser alterado pelo sistema';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_sensitive_order_updates ON public.orders;
CREATE TRIGGER trg_block_sensitive_order_updates
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.block_sensitive_order_updates();


-- ============================================================================
-- PARTE 7: Proteção de Perfil, Avaliação e Status em partners
-- ============================================================================

CREATE OR REPLACE FUNCTION public.block_partner_sensitive_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN

    IF NEW.average_rating IS DISTINCT FROM OLD.average_rating
       OR NEW.total_ratings IS DISTINCT FROM OLD.total_ratings THEN
      RAISE EXCEPTION 'Avaliações só podem ser calculadas pelo sistema';
    END IF;

    IF NEW.active IS DISTINCT FROM OLD.active
       OR NEW.verified IS DISTINCT FROM OLD.verified THEN
      RAISE EXCEPTION 'Status ativo/verificado só pode ser alterado pela administração';
    END IF;

    IF NEW.commission_percentage IS DISTINCT FROM OLD.commission_percentage THEN
      RAISE EXCEPTION 'Comissão só pode ser alterada pela administração';
    END IF;
  END IF;

  IF NEW.mp_account_id IS DISTINCT FROM OLD.mp_account_id
     AND COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM public.partners p WHERE p.id = NEW.id AND p.user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'Conta Mercado Pago só pode ser alterada pelo próprio parceiro ou admin';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_partner_financial ON public.partners;
DROP TRIGGER IF EXISTS trg_block_partner_sensitive ON public.partners;
CREATE TRIGGER trg_block_partner_sensitive
  BEFORE UPDATE ON public.partners
  FOR EACH ROW EXECUTE FUNCTION public.block_partner_sensitive_change();


-- ============================================================================
-- PARTE 8: Módulo de Temas Sazonais & PWA Push Subscriptions
-- ============================================================================

-- 1) site_settings (Temas Black Friday & Natal)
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

INSERT INTO public.site_settings (id, active_theme, banner_enabled, banner_text, discount_badge_text)
VALUES (1, 'default', false, '', '')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Leitura pública das configurações do site" ON public.site_settings;
CREATE POLICY "Leitura pública das configurações do site"
  ON public.site_settings FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Apenas admins podem atualizar configurações" ON public.site_settings;
CREATE POLICY "Apenas admins podem atualizar configurações"
  ON public.site_settings FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 2) push_subscriptions alinhada com Web Push PWA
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

ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS subscription jsonb;
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS token text;
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT timezone('utc'::text, now());

CREATE INDEX IF NOT EXISTS idx_push_subs_user_id ON public.push_subscriptions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_push_subs_user_unique ON public.push_subscriptions(user_id);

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

-- 3) profiles: active_chat_id para controle de notificações push em chat aberto
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS active_chat_id text DEFAULT NULL;

-- 4) Trigger para notificações em mudanças críticas de status de pedidos
CREATE OR REPLACE FUNCTION public.notify_order_status_change()
RETURNS trigger AS $$
BEGIN
  IF NEW.status IN ('orcamento_enviado', 'em_andamento', 'em_manutencao', 'pronto', 'pronto_para_retirada', 'entregue', 'concluido', 'cancelado') 
     AND (OLD.status IS DISTINCT FROM NEW.status) THEN
    -- Acionado em mudanças críticas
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
-- FIM DA MASTER MIGRATION
-- ============================================================================

