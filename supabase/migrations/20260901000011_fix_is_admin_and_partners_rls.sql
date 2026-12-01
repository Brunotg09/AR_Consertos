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

DROP POLICY IF EXISTS "admin_full_access_partners" ON partners;
CREATE POLICY "admin_full_access_partners" ON partners
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());
