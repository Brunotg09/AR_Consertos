-- ============================================================
-- MIGRATION: Dedupe create_offered_service_order
-- Se o order_item já possui OS, retorna a existente em vez de criar outra.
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

  -- Já vinculado no item?
  SELECT service_order_id INTO v_so_id
  FROM public.order_items WHERE id = p_order_item_id;
  IF v_so_id IS NOT NULL THEN
    RETURN v_so_id;
  END IF;

  -- Já existe OS para este item?
  SELECT id INTO v_so_id
  FROM public.service_orders WHERE order_item_id = p_order_item_id LIMIT 1;
  IF v_so_id IS NOT NULL THEN
    UPDATE public.order_items SET service_order_id = v_so_id WHERE id = p_order_item_id;
    RETURN v_so_id;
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

  UPDATE public.order_items
  SET service_order_id = v_so_id
  WHERE id = p_order_item_id;

  RETURN v_so_id;
END;
$$;

-- Limpeza das duplicatas existentes (rode UMA vez):
-- Mantém a OS mais antiga por order_item e remove as demais
DELETE FROM public.partner_notifications
WHERE service_order_id IN (
  SELECT id FROM public.service_orders so
  WHERE so.order_item_id IS NOT NULL
    AND so.id NOT IN (
      SELECT DISTINCT ON (order_item_id) id
      FROM public.service_orders
      WHERE order_item_id IS NOT NULL
      ORDER BY order_item_id, created_at ASC
    )
);

DELETE FROM public.service_orders so
WHERE so.order_item_id IS NOT NULL
  AND so.id NOT IN (
    SELECT DISTINCT ON (order_item_id) id
    FROM public.service_orders
    WHERE order_item_id IS NOT NULL
    ORDER BY order_item_id, created_at ASC
  );
