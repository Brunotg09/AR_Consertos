-- ============================================================
-- MIGRATION: Permitir re-ofertar OS canceladas/arquivadas
-- Data: 2026-11-25
-- ============================================================

-- Adicionar 'cancelled' aos status permitidos para create_service_offer
-- Isso permite que o admin re-oferte uma OS que foi cancelada/arquivada
CREATE OR REPLACE FUNCTION public.create_service_offer(
  p_service_order_id uuid,
  p_category text,
  p_commission_percentage numeric,
  p_expiration_hours integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_partner_ids uuid[];
  v_total numeric;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem criar ofertas';
  END IF;

  IF p_category NOT IN ('Ar Condicionado', 'Geladeira', 'Máquina de Lavar', 'TV/Monitor', 'Outros') THEN
    RAISE EXCEPTION 'Categoria inválida';
  END IF;

  IF p_commission_percentage < 0 OR p_commission_percentage > 100 THEN
    RAISE EXCEPTION 'Comissão deve estar entre 0 e 100';
  END IF;

  IF p_expiration_hours IS NULL OR p_expiration_hours <= 0 THEN
    RAISE EXCEPTION 'Tempo de oferta inválido';
  END IF;

  SELECT COALESCE(total, amount_paid, 0) INTO v_total
  FROM public.service_orders WHERE id = p_service_order_id;

  IF v_total IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  SELECT array_agg(id) INTO v_partner_ids
  FROM public.partners
  WHERE active = true AND p_category = ANY(categories);

  IF v_partner_ids IS NULL OR array_length(v_partner_ids, 1) = 0 THEN
    RAISE EXCEPTION 'Nenhum parceiro ativo na categoria %', p_category;
  END IF;

  -- AGORA ACEITA TAMBÉM 'cancelled' para permitir re-ofertar OS arquivadas
  UPDATE public.service_orders SET
    status = 'offered',
    category = p_category,
    commission_percentage = p_commission_percentage,
    offered_to = v_partner_ids,
    offered_at = now(),
    offer_expires_at = now() + make_interval(hours => p_expiration_hours),
    updated_at = now()
  WHERE id = p_service_order_id
    AND status IN ('pending', 'expired', 'offered', 'cancelled');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OS não está disponível para oferta';
  END IF;

  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id, data)
  SELECT
    unnest(v_partner_ids),
    'service_offer',
    'Novo serviço disponível!',
    p_category || ' — ' || p_expiration_hours || 'h para aceitar',
    p_service_order_id,
    jsonb_build_object(
      'commission', p_commission_percentage,
      'expires_in_hours', p_expiration_hours,
      'category', p_category
    );

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_service_offer(uuid, text, numeric, integer) TO authenticated;