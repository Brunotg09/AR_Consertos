-- ============================================================
-- MIGRATION: RPC admin para vincular login ↔ parceiro
-- find_user_id_by_email: acha auth.users.id pelo email (admin-only)
-- Data: 2026-10-10
-- ============================================================

CREATE OR REPLACE FUNCTION public.find_user_id_by_email(p_email text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores';
  END IF;

  SELECT id INTO v_uid
  FROM auth.users
  WHERE lower(email) = lower(trim(p_email))
  LIMIT 1;

  RETURN v_uid;
END;
$$;

GRANT EXECUTE ON FUNCTION public.find_user_id_by_email(text) TO authenticated;
