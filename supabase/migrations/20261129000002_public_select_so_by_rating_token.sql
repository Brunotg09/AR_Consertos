-- ============================================================
-- MIGRATION: RPC pública para ler service_order por rating_token
-- Data: 2026-11-29
-- Descrição:
--   Permite ler os dados do serviço para a página de avaliação
--   pública sem autenticação, via RPC SECURITY DEFINER.
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_service_order_by_rating_token(
  p_rating_token uuid
) RETURNS SETOF service_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  RETURN QUERY
  SELECT *
  FROM public.service_orders
  WHERE rating_token = p_rating_token;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_service_order_by_rating_token(uuid) TO anon, authenticated;

-- Política RLS mais restritiva: só permite SELECT se o rating_token
-- for fornecido na query (o Supabase não expõe params na policy,
-- então usamos a RPC acima para leitura pública)
DROP POLICY IF EXISTS "public_select_so_by_rating_token" ON service_orders;

-- Policy que permite SELECT apenas para admins/gestores/parceiros/técnicos/clientes
-- (já existem policies específicas). Para avaliação pública, usa-se a RPC.