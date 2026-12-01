-- ============================================================
-- FIX: Admin access for dashboard and reports
--
-- The RLS policies require role='admin' in user_roles.
-- This migration ensures:
-- 1. Profiles: admin can read all
-- 2. Clientes: admin can read all
-- 3. Products: public read (no auth needed)
-- ============================================================

-- 1. Profiles: admin can read all, users can read own
DROP POLICY IF EXISTS "select_profiles_restricted" ON public.profiles;
DROP POLICY IF EXISTS "select_profiles_partner_scoped" ON public.profiles;
CREATE POLICY "select_profiles_admin_or_own" ON public.profiles FOR SELECT
  TO authenticated USING (
    auth.uid() = id
    OR is_admin()
  );

-- 2. User_private: admin can read all, users can read own
DROP POLICY IF EXISTS "select_user_private_restricted" ON public.user_private;
CREATE POLICY "select_user_private_admin_or_own" ON public.user_private FOR SELECT
  TO authenticated USING (
    auth.uid() = id
    OR is_admin()
  );

-- 3. Clientes: admin can read all, users can read linked ones
DROP POLICY IF EXISTS "select_all_clientes" ON public.clientes;
CREATE POLICY "select_clientes_admin_or_linked" ON public.clientes FOR SELECT
  TO authenticated USING (
    is_admin()
    OR user_id = auth.uid()
  );

-- 4. Ensure your admin user has the admin role
-- Run this manually with your actual user email:
-- INSERT INTO user_roles (user_id, role)
-- SELECT id, 'admin'::user_role_type FROM auth.users WHERE email = 'SEU_EMAIL@gmail.com'
-- ON CONFLICT DO NOTHING;
