-- ============================================================
-- SECURITY FIX: Restrict profiles and user_private SELECT
--
-- PROBLEM: USING (true) allows any authenticated user to read
-- all users' full names, phones, emails, birth dates, etc.
--
-- FIX: Users can only read their own profile/user_private.
-- Admins can read all (for admin panel functionality).
-- ============================================================

-- 1. Profiles: users can read own, admin can read all
DROP POLICY IF EXISTS "select_all_profiles" ON public.profiles;
CREATE POLICY "select_profiles_restricted" ON public.profiles FOR SELECT
  TO authenticated USING (
    auth.uid() = id
    OR EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- 2. User_private: users can read own, admin can read all
DROP POLICY IF EXISTS "select_all_user_private" ON public.user_private;
CREATE POLICY "select_user_private_restricted" ON public.user_private FOR SELECT
  TO authenticated USING (
    auth.uid() = id
    OR EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- 3. Profiles need a broader read for partner pages (partner_gestor can see their partner's users)
DROP POLICY IF EXISTS "select_profiles_restricted" ON public.profiles;
CREATE POLICY "select_profiles_partner_scoped" ON public.profiles FOR SELECT
  TO authenticated USING (
    auth.uid() = id
    OR EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
    OR EXISTS (
      SELECT 1 FROM user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.role = 'partner_gestor'
        AND ur.partner_id = profiles.partner_id
    )
  );
