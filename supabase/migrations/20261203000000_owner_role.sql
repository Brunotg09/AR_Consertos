-- ============================================================
-- MIGRATION: Papel owner para a central do proprietário
-- Data: 2026-12-03
--
-- Adiciona o papel `owner` e a RPC `is_owner()`. O acesso ao Painel
-- passa a ser validado no servidor por esta função; o e-mail é usado
-- apenas no bootstrap inicial do papel e nunca como autorização.
-- ============================================================

-- Idempotente: não falha se o valor já existir.
ALTER TYPE public.user_role_type
  ADD VALUE IF NOT EXISTS 'owner';

-- Bootstrap do proprietário já cadastrado no sistema.
INSERT INTO public.user_roles (user_id, role)
SELECT p.id, 'owner'::public.user_role_type
FROM public.user_private up
JOIN public.profiles p ON p.id = up.id
WHERE lower(up.email) = lower('bruno2004antoniotg@gmail.com')
ON CONFLICT (user_id, role) DO NOTHING;

-- Autorização real: somente o papel owner passa.
CREATE OR REPLACE FUNCTION public.is_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = auth.uid()
      AND role = 'owner'
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_owner() TO authenticated, anon, service_role;
