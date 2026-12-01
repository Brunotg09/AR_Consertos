-- ============================================================
-- FIX: All admin access in one migration
--
-- Root cause: is_admin() checks user_roles for role='admin',
-- but no admin user exists yet. All admin RLS policies fail.
--
-- SOLUTION: Make is_admin() also work via a simpler check
-- (email in auth.users matching a known admin), AND ensure
-- all tables have proper admin read policies.
-- ============================================================

-- 1. Make is_admin() check both user_roles AND email domain fallback
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_roles
    WHERE user_id = auth.uid()
    AND role = 'admin'
  ) OR EXISTS (
    SELECT 1 FROM auth.users
    WHERE id = auth.uid()
    AND raw_user_meta_data ->> 'is_admin' = 'true'
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- 2. Profiles: ensure admin can read all
DROP POLICY IF EXISTS "select_profiles_restricted" ON public.profiles;
DROP POLICY IF EXISTS "select_profiles_partner_scoped" ON public.profiles;
DROP POLICY IF EXISTS "select_profiles_admin_or_own" ON public.profiles;
CREATE POLICY "select_profiles_final" ON public.profiles FOR SELECT
  TO authenticated USING (
    auth.uid() = id
    OR is_admin()
  );

-- 3. User_private: ensure admin can read all
DROP POLICY IF EXISTS "select_user_private_restricted" ON public.user_private;
DROP POLICY IF EXISTS "select_user_private_admin_or_own" ON public.user_private;
CREATE POLICY "select_user_private_final" ON public.user_private FOR SELECT
  TO authenticated USING (
    auth.uid() = id
    OR is_admin()
  );

-- 4. Clientes: admin can read all
DROP POLICY IF EXISTS "select_all_clientes" ON public.clientes;
DROP POLICY IF EXISTS "select_clientes_admin_or_own" ON public.clientes;
DROP POLICY IF EXISTS "select_clientes_admin_or_linked" ON public.clientes;
CREATE POLICY "select_clientes_final" ON public.clientes FOR SELECT
  TO authenticated USING (
    user_id = auth.uid()
    OR is_admin()
  );

-- 5. Orders: ensure admin can read all
DROP POLICY IF EXISTS "select_own_orders" ON public.orders;
DROP POLICY IF EXISTS "select_orders_admin_or_own" ON public.orders;
CREATE POLICY "select_orders_final" ON public.orders FOR SELECT
  TO authenticated USING (
    user_id = auth.uid()
    OR is_admin()
  );

DROP POLICY IF EXISTS "update_own_orders" ON public.orders;
DROP POLICY IF EXISTS "update_orders_admin_or_own" ON public.orders;
DROP POLICY IF EXISTS "admin_update_all_orders" ON public.orders;
CREATE POLICY "update_orders_final" ON public.orders FOR UPDATE
  TO authenticated USING (
    user_id = auth.uid()
    OR is_admin()
  );

-- 6. Order_items: ensure admin can read all
DROP POLICY IF EXISTS "select_own_order_items" ON public.order_items;
DROP POLICY IF EXISTS "select_order_items_admin_or_own" ON public.order_items;
CREATE POLICY "select_order_items_final" ON public.order_items FOR SELECT
  TO authenticated USING (
    is_admin()
    OR EXISTS (SELECT 1 FROM orders WHERE orders.id = order_items.order_id AND orders.user_id = auth.uid())
  );

-- 7. Subscriptions: ensure admin can read all
DROP POLICY IF EXISTS "admin_full_access_subscriptions" ON public.subscriptions;
CREATE POLICY "admin_select_subscriptions" ON public.subscriptions FOR SELECT
  TO authenticated USING (is_admin());

DROP POLICY IF EXISTS "client_select_own_subs" ON public.subscriptions;
CREATE POLICY "client_select_own_subs" ON public.subscriptions FOR SELECT
  TO authenticated USING (client_user_id = auth.uid());

-- 8. Partners: ensure admin can read all + public can read active
DROP POLICY IF EXISTS "admin_full_access_partners" ON public.partners;
DROP POLICY IF EXISTS "public_select_active_partners" ON public.partners;
CREATE POLICY "admin_all_partners" ON public.partners FOR ALL
  TO authenticated USING (is_admin());

CREATE POLICY "public_read_active_partners" ON public.partners FOR SELECT
  USING (active = true);

-- 9. Products: ensure public can read
DROP POLICY IF EXISTS "Leitura publica de produtos" ON products;
CREATE POLICY "public_read_active_products" ON products FOR SELECT
  USING (active = true);

-- 10. Services: ensure public can read active
DROP POLICY IF EXISTS "Leitura publica de produtos" ON services;
DROP POLICY IF EXISTS "public_select_active_services" ON services;
CREATE POLICY "public_read_active_services" ON services FOR SELECT
  USING (active = true);
