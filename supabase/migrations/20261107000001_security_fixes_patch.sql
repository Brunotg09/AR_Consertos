-- ============================================================
-- MIGRATION: Patch de Segurança Completo (Auditoria 07/11/2026)
--
-- Fecha vulnerabilidades críticas e altas identificadas na auditoria:
--   1. RPCs de estoque (managed_decrement_stock, etc.) restritas a admin/sistema
--   2. Bloqueio de bypass de 2FA via UPDATE direto em profiles
--   3. Validação autoritativa de preços em order_items (fecha spoofing de R$ 1,00 em dinheiro)
--   4. Remoção de DELETE de pedidos por clientes e proteção de colunas sensíveis em orders
--   5. Bloqueio de auto-avaliação e manipulação de status em partners
--
-- Idempotente — seguro para executar no SQL Editor do Supabase.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Estoque: Proteger managed_decrement_stock e managed_increment_stock
-- ------------------------------------------------------------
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
  -- Apenas administradores ou chamadas de sistema (service_role)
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
  -- Apenas administradores ou chamadas de sistema (service_role)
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

-- Revoga execução pública das funções de estoque
REVOKE EXECUTE ON FUNCTION public.managed_decrement_stock(integer, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.managed_increment_stock(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.managed_decrement_stock(integer, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.managed_increment_stock(integer, integer) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 2. 2FA: Bloquear bypass via UPDATE direto na tabela profiles
-- ------------------------------------------------------------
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

-- ------------------------------------------------------------
-- 3. Pedidos: Forçar Preço Autoritativo em order_items (Fecha exploit de R$ 1,00)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_authoritative_order_item_price()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_real_price numeric;
BEGIN
  -- Se for produto, o preço SEMPRE vem da tabela oficial products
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

-- ------------------------------------------------------------
-- 4. Orders: Travar DELETE de clientes e proteger colunas sensíveis
-- ------------------------------------------------------------
-- Clientes NÃO podem deletar pedidos do banco
DROP POLICY IF EXISTS "delete_own_orders" ON public.orders;
DROP POLICY IF EXISTS "delete_orders_admin_or_own" ON public.orders;
DROP POLICY IF EXISTS "admin_delete_orders" ON public.orders;

CREATE POLICY "admin_delete_orders" ON public.orders FOR DELETE
  TO authenticated USING (public.is_admin());

-- Trigger para impedir cliente de adulterar campos sensíveis de orders
CREATE OR REPLACE FUNCTION public.block_sensitive_order_updates()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Se não for admin ou service_role, trava colunas sensíveis
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    
    -- Não pode trocar o dono do pedido
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'user_id do pedido não pode ser alterado';
    END IF;

    -- Não pode fraudar o ID do pagamento MP
    IF NEW.mp_payment_id IS DISTINCT FROM OLD.mp_payment_id THEN
      RAISE EXCEPTION 'mp_payment_id só pode ser atualizado pelo gateway de pagamento';
    END IF;

    -- Não pode transferir o parceiro diretamente
    IF NEW.partner_id IS DISTINCT FROM OLD.partner_id THEN
      RAISE EXCEPTION 'partner_id só pode ser alterado pela administração';
    END IF;

    -- Não pode reduzir ou alterar o total arbitrariamente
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

-- ------------------------------------------------------------
-- 5. Partners: Bloquear alteração de rating, status e verified pelo parceiro
-- ------------------------------------------------------------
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

  -- Conta MP só pode ser alterada pelo próprio dono do parceiro ou admin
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

