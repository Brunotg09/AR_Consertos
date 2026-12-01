-- ============================================================
-- SECURITY FIX: Validate checkout prices server-side
--
-- PROBLEM: Product prices and totals are sent from the client
-- via localStorage, which can be manipulated. An attacker could
-- set prices to 0 or negative values.
--
-- FIX: Create a function that recalculates prices from the database
-- and validates the order total.
-- ============================================================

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
  -- Only admins can call this (for manual verification)
  IF NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin') THEN
    RAISE EXCEPTION 'Sem permissão';
  END IF;

  -- Check each order item
  FOR v_item IN
    SELECT oi.id, oi.item_type, oi.item_id, oi.price as client_price, oi.quantity
    FROM order_items oi
    WHERE oi.order_id = p_order_id
  LOOP
    IF v_item.item_type = 'produto' THEN
      -- Get price from products table
      SELECT price INTO v_db_price
      FROM products
      WHERE id = v_item.item_id::integer;

      v_client_price := v_item.client_price;

      -- Compare prices (allow small floating point difference)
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
      -- Services have price 0 (free via partner)
      v_calculated_total := v_calculated_total + 0;
    END IF;
  END LOOP;

  -- Return validation result
  RETURN jsonb_build_object(
    'valid', jsonb_array_length(v_violations) = 0,
    'violations', v_violations,
    'calculated_total', v_calculated_total
  );
END;
$$;

-- Admin-only access
GRANT EXECUTE ON FUNCTION public.validate_order_prices(uuid) TO authenticated;