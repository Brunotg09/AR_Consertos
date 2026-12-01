-- ============================================================
-- MIGRATION: Fix create_offered_service_order status
-- O SO era criado já com status 'offered', mas create_service_offer
-- exige status 'pending' (ou 'expired') para aplicar a oferta.
-- Data: 2026-10-11
-- ============================================================

CREATE OR REPLACE FUNCTION public.create_offered_service_order(
  p_order_id uuid,
  p_order_item_id integer,
  p_client_name text,
  p_client_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_scheduled_date timestamptz DEFAULT NULL,
  p_total numeric DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so_id uuid;
  v_order orders%ROWTYPE;
  v_address text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem criar OSs';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF v_order IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;

  v_address := COALESCE(p_address, v_order.notes, 'Endereço não informado');

  INSERT INTO public.service_orders (
    order_id, order_item_id, client_name, client_phone,
    address, scheduled_date, status, total, remaining_amount
  ) VALUES (
    p_order_id, p_order_item_id, p_client_name, p_client_phone,
    v_address, COALESCE(p_scheduled_date, now()), 'pending', p_total, p_total
  ) RETURNING id INTO v_so_id;

  -- Vincular item
  UPDATE public.order_items
  SET service_order_id = v_so_id
  WHERE id = p_order_item_id;

  RETURN v_so_id;
END;
$$;

-- Também tolerar OSs que ficaram 'offered' sem oferta formal (bug antigo)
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

  UPDATE public.service_orders SET
    status = 'offered',
    category = p_category,
    commission_percentage = p_commission_percentage,
    offered_to = v_partner_ids,
    offered_at = now(),
    offer_expires_at = now() + make_interval(hours => p_expiration_hours),
    updated_at = now()
  WHERE id = p_service_order_id
    AND status IN ('pending', 'expired', 'offered');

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
