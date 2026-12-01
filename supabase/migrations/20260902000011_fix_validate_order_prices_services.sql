-- FIX: validate_order_prices now validates service prices too
-- (previously hardcoded to 0 for all services)

CREATE OR REPLACE FUNCTION public.validate_order_prices(
  p_order_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  v_item RECORD;
  v_db_price numeric;
  v_client_price numeric;
  v_calculated_total numeric := 0;
  v_violations jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin') THEN
    RAISE EXCEPTION 'Sem permissão';
  END IF;

  FOR v_item IN
    SELECT oi.id, oi.item_type, oi.item_id, oi.price as client_price, oi.quantity
    FROM order_items oi
    WHERE oi.order_id = p_order_id
  LOOP
    IF v_item.item_type = 'produto' THEN
      SELECT price INTO v_db_price
      FROM products
      WHERE id = v_item.item_id::integer;

      v_client_price := v_item.client_price;

      IF v_db_price IS NOT NULL AND ABS(COALESCE(v_db_price, 0) - COALESCE(v_client_price, 0)) > 0.01 THEN
        v_violations := v_violations || jsonb_build_object(
          'item_id', v_item.item_id,
          'client_price', v_client_price,
          'db_price', v_db_price,
          'difference', v_db_price - v_client_price
        );
      END IF;

      v_calculated_total := v_calculated_total + COALESCE(v_db_price, 0) * COALESCE(v_item.quantity, 1);
    ELSE
      -- Services: validate price against partner_services.price
      SELECT ps.price INTO v_db_price
      FROM partner_services ps
      WHERE ps.service_id = v_item.item_id;

      v_client_price := v_item.client_price;

      IF v_db_price IS NOT NULL AND ABS(COALESCE(v_db_price, 0) - COALESCE(v_client_price, 0)) > 0.01 THEN
        v_violations := v_violations || jsonb_build_object(
          'item_id', v_item.item_id,
          'client_price', v_client_price,
          'db_price', v_db_price,
          'difference', v_db_price - v_client_price
        );
      END IF;

      v_calculated_total := v_calculated_total + COALESCE(v_client_price, 0);
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'valid', jsonb_array_length(v_violations) = 0,
    'violations', v_violations,
    'calculated_total', v_calculated_total
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.validate_order_prices(uuid) TO authenticated;
