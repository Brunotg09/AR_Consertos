-- ============================================================
-- Security Fix: Add authorization checks to vulnerable RPCs
-- ============================================================

-- 0. Drop old insecure stock functions if they still exist
DROP FUNCTION IF EXISTS public.decrement_stock(integer, integer);
DROP FUNCTION IF EXISTS public.increment_stock(integer, integer);

-- Drop managed versions too (return type may change from void to jsonb)
DROP FUNCTION IF EXISTS public.managed_decrement_stock(integer, integer);
DROP FUNCTION IF EXISTS public.managed_increment_stock(integer, integer);

-- 1. delete_order_with_items: only admin or order owner can delete
DROP FUNCTION IF EXISTS public.delete_order_with_items(uuid);
CREATE OR REPLACE FUNCTION public.delete_order_with_items(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_owner uuid;
BEGIN
  -- Get the order owner
  SELECT user_id INTO v_order_owner
  FROM public.orders
  WHERE id = p_order_id;

  IF v_order_owner IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;

  -- Check: must be admin OR the order owner
  IF NOT (public.is_admin() OR auth.uid() = v_order_owner) THEN
    RAISE EXCEPTION 'Sem permissão para deletar este pedido';
  END IF;

  -- Delete order_items
  DELETE FROM public.order_items
  WHERE order_id = p_order_id;

  -- Delete the order
  DELETE FROM public.orders
  WHERE id = p_order_id;
END;
$$;

-- 2. managed_decrement_stock: only admin or staff can adjust stock
CREATE OR REPLACE FUNCTION public.managed_decrement_stock(product_id integer, qty integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_stock integer;
  v_new_stock integer;
BEGIN
  -- Authorization: only admin can directly decrement stock
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão para alterar estoque');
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

-- 3. managed_increment_stock: only admin or staff can adjust stock
CREATE OR REPLACE FUNCTION public.managed_increment_stock(product_id integer, qty integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_stock integer;
  v_new_stock integer;
BEGIN
  -- Authorization: only admin can directly increment stock
  IF NOT public.is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão para alterar estoque');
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

-- 4. get_partner_technicians: only admin or that partner's gestor/admin
CREATE OR REPLACE FUNCTION get_partner_technicians(p_partner_id uuid)
RETURNS TABLE (
  id uuid,
  user_id uuid,
  full_name text,
  email text,
  cpf text,
  active boolean
) AS $$
BEGIN
  -- Authorization: must be admin OR have a role in this partner
  IF NOT (
    public.is_admin() OR
    EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_roles.user_id = auth.uid()
        AND user_roles.partner_id = p_partner_id
        AND user_roles.role IN ('admin', 'partner_gestor')
    )
  ) THEN
    RAISE EXCEPTION 'Sem permissão para ver técnicos deste parceiro';
  END IF;

  RETURN QUERY
  SELECT
    pt.id,
    pt.user_id,
    p.full_name,
    up.email,
    pt.cpf,
    pt.active
  FROM partner_technicians pt
  JOIN profiles p ON p.id = pt.user_id
  JOIN user_private up ON up.id = pt.user_id
  WHERE pt.partner_id = p_partner_id
  ORDER BY p.full_name;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5. get_partner_stats: only admin or that partner's gestor/admin
CREATE OR REPLACE FUNCTION get_partner_stats(p_partner_id uuid)
RETURNS TABLE (
  total_os_today bigint,
  total_os_pending bigint,
  total_os_completed_month bigint,
  total_techs_active bigint,
  total_subs_active bigint
) AS $$
BEGIN
  -- Authorization: must be admin OR have a role in this partner
  IF NOT (
    public.is_admin() OR
    EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_roles.user_id = auth.uid()
        AND user_roles.partner_id = p_partner_id
        AND user_roles.role IN ('admin', 'partner_gestor')
    )
  ) THEN
    RAISE EXCEPTION 'Sem permissão para ver estatísticas deste parceiro';
  END IF;

  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM service_orders
     WHERE partner_id = p_partner_id
     AND scheduled_date::date = CURRENT_DATE
     AND status NOT IN ('completed', 'cancelled')),

    (SELECT COUNT(*) FROM service_orders
     WHERE partner_id = p_partner_id
     AND status IN ('assigned_partner', 'assigned_tech')),

    (SELECT COUNT(*) FROM service_orders
     WHERE partner_id = p_partner_id
     AND status = 'completed'
     AND completed_at >= date_trunc('month', now())),

    (SELECT COUNT(*) FROM partner_technicians
     WHERE partner_id = p_partner_id AND active = true),

    (SELECT COUNT(*) FROM subscriptions
     WHERE partner_id = p_partner_id AND status = 'active');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;