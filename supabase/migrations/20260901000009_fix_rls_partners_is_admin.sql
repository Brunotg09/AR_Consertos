-- ============================================================
-- FIX: RLS policies para parceiros funcionar com is_admin()
-- Data: 2026-09-01
-- ============================================================

-- Partners
DROP POLICY IF EXISTS "admin_full_access_partners" ON partners;
CREATE POLICY "admin_full_access_partners" ON partners
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- User Roles
DROP POLICY IF EXISTS "admin_full_access_roles" ON user_roles;
CREATE POLICY "admin_full_access_roles" ON user_roles
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- Partner Technicians
DROP POLICY IF EXISTS "admin_full_access_partner_tech" ON partner_technicians;
CREATE POLICY "admin_full_access_partner_tech" ON partner_technicians
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- Service Orders
DROP POLICY IF EXISTS "admin_full_access_so" ON service_orders;
CREATE POLICY "admin_full_access_so" ON service_orders
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- Subscriptions
DROP POLICY IF EXISTS "admin_full_access_subscriptions" ON subscriptions;
CREATE POLICY "admin_full_access_subscriptions" ON subscriptions
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- Service Order Photos
DROP POLICY IF EXISTS "admin_full_access_so_photos" ON service_order_photos;
CREATE POLICY "admin_full_access_so_photos" ON service_order_photos
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
