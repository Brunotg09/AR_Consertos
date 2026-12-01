-- Verificar se seu usuário está em user_private
SELECT * FROM user_private WHERE id = auth.uid();

-- Se não retornar nada, insira seu usuário (troque o email pelo seu):
INSERT INTO user_private (id, email)
SELECT id, email FROM auth.users WHERE email = 'SEU_EMAIL@gmail.com'
ON CONFLICT (id) DO NOTHING;

-- Criar função is_admin se não existir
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
    SELECT 1 FROM user_private WHERE id = auth.uid()
  );
END;
$$;

-- Criar policy para admin ver parceiros
DROP POLICY IF EXISTS "admin_full_access_partners" ON partners;
CREATE POLICY "admin_full_access_partners" ON partners
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
