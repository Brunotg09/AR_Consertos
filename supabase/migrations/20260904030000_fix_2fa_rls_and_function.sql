-- =============================================
-- FIX 2FA: RLS + SECURITY DEFINER function
-- Execute no Supabase Dashboard → SQL Editor
-- =============================================

-- 1. Garante que as colunas existem
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS email_2fa_enabled BOOLEAN DEFAULT FALSE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS two_fa_verified_at TIMESTAMPTZ DEFAULT NULL;

-- 2. RLS: permite que o usuário leia e atualize seu próprio profile
DO $$
BEGIN
  -- SELECT policy
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies 
    WHERE tablename = 'profiles' 
    AND policyname = 'select_own_profile'
  ) THEN
    CREATE POLICY select_own_profile ON profiles
      FOR SELECT USING (auth.uid() = id);
  END IF;

  -- UPDATE policy (para gravar two_fa_verified_at e email_2fa_enabled)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies 
    WHERE tablename = 'profiles' 
    AND policyname = 'update_own_profile'
  ) THEN
    CREATE POLICY update_own_profile ON profiles
      FOR UPDATE USING (auth.uid() = id);
  END IF;
END $$;

-- 3. Garante que RLS está habilitado
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

-- 4. SECURITY DEFINER function: bypassa RLS no middleware
-- (usada como fallback caso a policy não funcione)
CREATE OR REPLACE FUNCTION check_user_2fa(uid UUID)
RETURNS TABLE(enabled BOOLEAN, verified_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT p.email_2fa_enabled, p.two_fa_verified_at
  FROM profiles p
  WHERE p.id = uid;
END;
$$;

-- 5. Permite que o client anon chame a function
GRANT EXECUTE ON FUNCTION check_user_2fa(UUID) TO anon;
GRANT EXECUTE ON FUNCTION check_user_2fa(UUID) TO authenticated;
