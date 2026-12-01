-- ============================================================
-- FIX: Public read access for partners and banners
--
-- Problem: partner_services does JOIN with partners, but partners
-- has no public SELECT policy. Banners admin page also needs
-- is_admin() to work.
-- ============================================================

-- 1. Partners: public can read active partners (for join with partner_services)
CREATE POLICY "public_select_active_partners" ON partners
  FOR SELECT USING (active = true);

-- 2. Ensure banners read policy works for anon
-- (already has "Leitura pública de banners" FOR SELECT TO anon, authenticated)
-- Just ensure the write policy uses is_admin() properly
DROP POLICY IF EXISTS "Escrita de banners restrita para admins" ON banners;
CREATE POLICY "admin_manage_banners" ON banners
  FOR ALL TO authenticated
  USING (is_admin())
  WITH CHECK (is_admin());

-- 3. Ensure services public read works
DROP POLICY IF EXISTS "public_select_active_services" ON services;
CREATE POLICY "public_select_active_services" ON services
  FOR SELECT USING (active = true);

-- 4. Ensure hidden_services admin policy works
DROP POLICY IF EXISTS "Admin acesso a hidden_services" ON hidden_services;
CREATE POLICY "admin_manage_hidden_services" ON hidden_services
  FOR ALL TO authenticated
  USING (is_admin())
  WITH CHECK (is_admin());
