-- ============================================================
-- MIGRATION: RPC is_partner() — consolida verificação de parceiro
-- Data: 2026-11-23
--
-- Substitui a lógica de cascata de 3 queries no middleware
-- (/parceiro) por uma única chamada RPC SECURITY DEFINER.
--
-- Lógica: um usuário é "parceiro" se:
--   1. Tem linha em partners com active != false (parceiro direto)
--   2. Tem partner_id em profiles (membro de parceiro)
--   3. Tem partner_id em user_roles (gestor associado)
--   4. É admin (admin acessa tudo)
--
-- Idempotente — pode ser rodada múltiplas vezes.
-- ============================================================

CREATE OR REPLACE FUNCTION public.is_partner()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    -- 1. Admin tem acesso irrestrito
    public.is_admin()
    OR
    -- 2. Parceiro direto com conta ativa
    EXISTS (
      SELECT 1 FROM public.partners
      WHERE user_id = auth.uid()
        AND active IS DISTINCT FROM false
    )
    OR
    -- 3. Membro vinculado via profiles.partner_id
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND partner_id IS NOT NULL
    )
    OR
    -- 4. Gestor vinculado via user_roles.partner_id
    EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid()
        AND partner_id IS NOT NULL
    );
$$;

-- Grants: authenticated pode chamar (middleware roda com sessão do usuário)
REVOKE ALL ON FUNCTION public.is_partner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_partner() TO authenticated, service_role;

COMMENT ON FUNCTION public.is_partner() IS
  'Retorna true se o usuário autenticado tem acesso ao painel /parceiro.
   Consolida a lógica de 3 queries sequenciais do middleware em uma única chamada RPC.
   SECURITY DEFINER — lê partners, profiles e user_roles sem depender do RLS do chamador.';
