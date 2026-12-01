-- ============================================================
-- FIX COMPLETO: RLS policies para admin funcionar corretamente
-- Data: 2026-09-01
-- Problema: Admin não vê pedidos, serviços, etc. porque as policies
--           originais não tinham is_admin() e minhas migrations
--           criaram policies conflitantes usando user_roles
-- ============================================================

-- ============================================================
-- 1. SERVICES - limpar policies conflitantes
-- ============================================================
DROP POLICY IF EXISTS "public_select_active_services" ON services;
DROP POLICY IF EXISTS "admin_select_all_services" ON services;
DROP POLICY IF EXISTS "Leitura publica de produtos" ON services;

-- Manter política original (já existe de 20260718120000):
-- "Leitura publica de servicos ativos" TO anon, authenticated USING (active = true)
-- "Admin manage services" TO authenticated USING (is_admin())

-- ============================================================
-- 2. ORDERS - adicionar is_admin() para admin ver tudo
-- ============================================================
DROP POLICY IF EXISTS "select_own_orders" ON orders;
CREATE POLICY "select_own_orders" ON orders FOR SELECT
  TO authenticated USING (auth.uid() = user_id OR is_admin());

DROP POLICY IF EXISTS "insert_own_orders" ON orders;
CREATE POLICY "insert_own_orders" ON orders FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id OR is_admin());

DROP POLICY IF EXISTS "update_own_orders" ON orders;
CREATE POLICY "update_own_orders" ON orders FOR UPDATE
  TO authenticated USING (auth.uid() = user_id OR is_admin())
  WITH CHECK (auth.uid() = user_id OR is_admin());

DROP POLICY IF EXISTS "delete_own_orders" ON orders;
CREATE POLICY "delete_own_orders" ON orders FOR DELETE
  TO authenticated USING (auth.uid() = user_id OR is_admin());

-- Remover policies extras que eu criei
DROP POLICY IF EXISTS "admin_select_all_orders" ON orders;
DROP POLICY IF EXISTS "admin_update_all_orders" ON orders;

-- ============================================================
-- 3. ORDER_ITEMS - adicionar is_admin()
-- ============================================================
DROP POLICY IF EXISTS "select_own_order_items" ON order_items;
CREATE POLICY "select_own_order_items" ON order_items FOR SELECT
  TO authenticated USING (
    EXISTS (SELECT 1 FROM orders WHERE orders.id = order_items.order_id AND (orders.user_id = auth.uid() OR is_admin()))
  );

DROP POLICY IF EXISTS "insert_own_order_items" ON order_items;
CREATE POLICY "insert_own_order_items" ON order_items FOR INSERT
  TO authenticated WITH CHECK (
    EXISTS (SELECT 1 FROM orders WHERE orders.id = order_items.order_id AND (orders.user_id = auth.uid() OR is_admin()))
  );

DROP POLICY IF EXISTS "update_own_order_items" ON order_items;
CREATE POLICY "update_own_order_items" ON order_items FOR UPDATE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM orders WHERE orders.id = order_items.order_id AND (orders.user_id = auth.uid() OR is_admin()))
  ) WITH CHECK (
    EXISTS (SELECT 1 FROM orders WHERE orders.id = order_items.order_id AND (orders.user_id = auth.uid() OR is_admin()))
  );

DROP POLICY IF EXISTS "delete_own_order_items" ON order_items;
CREATE POLICY "delete_own_order_items" ON order_items FOR DELETE
  TO authenticated USING (
    EXISTS (SELECT 1 FROM orders WHERE orders.id = order_items.order_id AND (orders.user_id = auth.uid() OR is_admin()))
  );

-- ============================================================
-- 4. CLIENTES - admin precisa ver todos
-- ============================================================
-- Verificar se já existe policy de admin para clientes
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'admin_select_all_clientes' AND tablename = 'clientes'
  ) THEN
    CREATE POLICY "admin_select_all_clientes" ON clientes
      FOR SELECT TO authenticated USING (is_admin());
  END IF;
END $$;

-- ============================================================
-- 5. PROFILES - admin pode ver todos
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'admin_select_all_profiles' AND tablename = 'profiles'
  ) THEN
    CREATE POLICY "admin_select_all_profiles" ON profiles
      FOR SELECT TO authenticated USING (is_admin());
  END IF;
END $$;

-- ============================================================
-- 6. PRODUCTS - admin pode ver todos (incluindo inativos)
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'admin_select_all_products' AND tablename = 'products'
  ) THEN
    CREATE POLICY "admin_select_all_products" ON products
      FOR SELECT TO authenticated USING (is_admin());
  END IF;
END $$;

-- ============================================================
-- 7. BANNERS - admin pode ver todos
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'admin_select_all_banners' AND tablename = 'banners'
  ) THEN
    CREATE POLICY "admin_select_all_banners" ON banners
      FOR SELECT TO authenticated USING (is_admin());
  END IF;
END $$;

-- ============================================================
-- 8. CHAT_SESSIONS - admin pode ver todas
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'admin_select_all_chat_sessions' AND tablename = 'chat_sessions'
  ) THEN
    CREATE POLICY "admin_select_all_chat_sessions" ON chat_sessions
      FOR SELECT TO authenticated USING (is_admin());

    CREATE POLICY "admin_update_all_chat_sessions" ON chat_sessions
      FOR UPDATE TO authenticated USING (is_admin())
      WITH CHECK (is_admin());
  END IF;
END $$;

-- ============================================================
-- 9. CHAT_MESSAGES - admin pode ver todas
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE policyname = 'admin_select_all_chat_messages' AND tablename = 'chat_messages'
  ) THEN
    CREATE POLICY "admin_select_all_chat_messages" ON chat_messages
      FOR SELECT TO authenticated USING (is_admin());

    CREATE POLICY "admin_insert_all_chat_messages" ON chat_messages
      FOR INSERT TO authenticated WITH CHECK (is_admin());
  END IF;
END $$;

-- ============================================================
-- 10. PARTNERS - admin pode ver todos
-- ============================================================
DROP POLICY IF EXISTS "admin_full_access_partners" ON partners;
CREATE POLICY "admin_full_access_partners" ON partners
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- ============================================================
-- 11. USER_ROLES - admin pode ver todos
-- ============================================================
DROP POLICY IF EXISTS "admin_full_access_roles" ON user_roles;
CREATE POLICY "admin_full_access_roles" ON user_roles
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- ============================================================
-- 12. PARTNER_TECHNICIANS - admin pode ver todos
-- ============================================================
DROP POLICY IF EXISTS "admin_full_access_partner_tech" ON partner_technicians;
CREATE POLICY "admin_full_access_partner_tech" ON partner_technicians
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- ============================================================
-- 13. SERVICE_ORDERS - admin pode ver todos
-- ============================================================
DROP POLICY IF EXISTS "admin_full_access_so" ON service_orders;
CREATE POLICY "admin_full_access_so" ON service_orders
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- ============================================================
-- 14. SUBSCRIPTIONS - admin pode ver todos
-- ============================================================
DROP POLICY IF EXISTS "admin_full_access_subscriptions" ON subscriptions;
CREATE POLICY "admin_full_access_subscriptions" ON subscriptions
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- ============================================================
-- 15. SERVICE_ORDER_PHOTOS - admin pode ver todos
-- ============================================================
DROP POLICY IF EXISTS "admin_full_access_so_photos" ON service_order_photos;
CREATE POLICY "admin_full_access_so_photos" ON service_order_photos
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
