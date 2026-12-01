-- Remover TODAS as policies da tabela user_roles que causam recursão
DROP POLICY IF EXISTS "admin_full_access_roles" ON user_roles;
DROP POLICY IF EXISTS "gestor_select_own_partner_users" ON user_roles;
DROP POLICY IF EXISTS "gestor_insert_own_partner_users" ON user_roles;
DROP POLICY IF EXISTS "gestor_update_own_partner_users" ON user_roles;

-- Recriar sem recursão - usa is_admin() que consulta user_private, não user_roles
CREATE POLICY "admin_full_access_roles" ON user_roles
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
