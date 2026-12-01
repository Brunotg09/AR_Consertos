-- ============================================================
-- MIGRATION: Avaliação pública de serviços (sem login obrigatório)
-- Data: 2026-11-28
-- ============================================================

-- 1. Coluna para token único de avaliação
ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS rating_token uuid DEFAULT gen_random_uuid() UNIQUE;

-- Índice para busca rápida por token
CREATE INDEX IF NOT EXISTS idx_service_orders_rating_token ON public.service_orders(rating_token);

-- 2. RPC público para avaliar via token (não exige auth)
CREATE OR REPLACE FUNCTION public.submit_service_rating_public(
  p_rating_token uuid,
  p_rating integer,
  p_review text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
BEGIN
  IF p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Nota deve ser entre 1 e 5';
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE rating_token = p_rating_token;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'Link de avaliação inválido ou expirado';
  END IF;

  IF v_so.status <> 'completed' THEN
    RAISE EXCEPTION 'Apenas serviços concluídos podem ser avaliados';
  END IF;

  IF v_so.rated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Este serviço já foi avaliado';
  END IF;

  -- Impedir que o próprio parceiro avalie o próprio serviço
  -- (verifica se o token foi usado pelo parceiro dono da OS)
  IF EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.id = COALESCE(v_so.accepted_by, v_so.partner_id)
      AND p.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'O parceiro que realizou o serviço não pode avaliá-lo';
  END IF;

  UPDATE public.service_orders
  SET rating = p_rating,
      review = NULLIF(trim(p_review), ''),
      rated_at = now(),
      updated_at = now()
  WHERE id = v_so.id;

  RETURN true;
END;
$$;

-- 3. RPC original (autenticado) - mantém para o histórico logado
-- Atualizado para também impedir o parceiro de se auto-avaliar
CREATE OR REPLACE FUNCTION public.submit_service_rating(
  p_service_order_id uuid,
  p_rating integer,
  p_review text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_partner_id uuid;
BEGIN
  IF p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Nota deve ser entre 1 e 5';
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'Serviço não encontrado';
  END IF;

  IF v_so.status <> 'completed' THEN
    RAISE EXCEPTION 'Apenas serviços concluídos podem ser avaliados';
  END IF;

  IF v_so.rated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Serviço já avaliado';
  END IF;

  -- Dono do pedido (quando vinculado a um pedido) ou o próprio cliente da OS
  IF v_so.order_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM orders o
      WHERE o.id = v_so.order_id AND o.user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Você não pode avaliar este serviço';
    END IF;
  END IF;

  -- Impedir auto-avaliação pelo parceiro
  v_partner_id := COALESCE(v_so.accepted_by, v_so.partner_id);
  IF EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.id = v_partner_id
      AND p.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'O parceiro que realizou o serviço não pode avaliá-lo';
  END IF;

  UPDATE public.service_orders
  SET rating = p_rating,
      review = NULLIF(trim(p_review), ''),
      rated_at = now(),
      updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$;

-- 4. Trigger de recálculo da média do parceiro (já existe, mantém)
-- O trigger recalc_partner_rating já está na migration anterior
-- e cobre ambos os casos (público e autenticado) pois roda no UPDATE de service_orders

-- 5. Garantir que rating_token seja gerado para OSs existentes que não têm
UPDATE public.service_orders
SET rating_token = gen_random_uuid()
WHERE rating_token IS NULL;

-- 6. Grant para authenticated e anon (público)
GRANT EXECUTE ON FUNCTION public.submit_service_rating_public(uuid, integer, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.submit_service_rating(uuid, integer, text) TO authenticated;