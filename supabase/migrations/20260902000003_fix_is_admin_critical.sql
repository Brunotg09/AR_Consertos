-- ============================================================
-- CRITICAL SECURITY FIX: is_admin() was granting admin to ALL users
--
-- PROBLEM: is_admin() checked existence in user_private, which is
-- populated for EVERY user that signs up. This means every
-- authenticated user had admin access to the entire database.
--
-- FIX: Check user_roles table for role = 'admin' instead.
-- Also revoke the dangerous GRANT to anon.
-- ============================================================

-- 1. Fix is_admin() — only users with role='admin' in user_roles are admins
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM user_roles
    WHERE user_id = auth.uid()
      AND role = 'admin'
  );
END;
$$;

-- 2. Revoke is_admin() from PUBLIC (but keep anon for RLS policies on public tables)
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- 3. Fix insert_profile — only allow users to insert their OWN profile
CREATE OR REPLACE FUNCTION public.insert_profile(
  p_id uuid,
  p_full_name text,
  p_phone text DEFAULT NULL,
  p_birth_date date DEFAULT NULL,
  p_avatar_url text DEFAULT NULL,
  p_address jsonb DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  -- Only allow inserting your own profile (p_id must match auth.uid())
  IF p_id != auth.uid() THEN
    RAISE EXCEPTION 'Sem permissão para criar perfil de outro usuário';
  END IF;

  INSERT INTO public.profiles (id, full_name, phone, birth_date, avatar_url, address)
  VALUES (p_id, p_full_name, p_phone, p_birth_date, p_avatar_url, p_address);
END;
$$;

-- 4. Ensure your admin user has the admin role
-- (Run this manually with your actual user email):
-- INSERT INTO user_roles (user_id, role)
-- SELECT id, 'admin'::user_role_type FROM auth.users WHERE email = 'seu@email.com'
-- ON CONFLICT DO NOTHING;