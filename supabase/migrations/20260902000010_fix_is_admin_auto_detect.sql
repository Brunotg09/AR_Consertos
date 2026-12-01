-- ============================================================
-- FIX: is_admin() + auto-insert admin with partner_id from profiles
-- ============================================================

-- 1. is_admin() checks user_roles OR known admin emails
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
    SELECT 1 FROM user_private
    WHERE id = auth.uid()
    AND email IN ('bruno2004antoniotg@gmail.com', 'anthony.rudyson@gmail.com')
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- 2. Auto-insert admin roles with partner_id from profiles
INSERT INTO user_roles (user_id, role, partner_id)
SELECT up.id, 'admin'::user_role_type, p.partner_id
FROM user_private up
JOIN profiles p ON p.id = up.id
WHERE up.email IN ('bruno2004antoniotg@gmail.com', 'anthony.rudyson@gmail.com')
AND NOT EXISTS (
  SELECT 1 FROM user_roles WHERE user_id = up.id AND role = 'admin'
);
