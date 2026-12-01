-- ============================================================
-- MIGRATION: Enrich get_partner_offers
-- Retorna mais detalhes: telefone, endereço completo, item do
-- pedido (nome/tipo), notas, coordenadas e total.
-- Data: 2026-10-11
-- ============================================================

CREATE OR REPLACE FUNCTION public.get_partner_offers()
RETURNS TABLE (
  id uuid,
  client_name text,
  client_phone text,
  address text,
  scheduled_date timestamptz,
  category text,
  service_type text,
  commission_percentage numeric,
  total numeric,
  offer_expires_at timestamptz,
  created_at timestamptz,
  order_id uuid,
  order_item_id integer,
  item_name text,
  item_description text,
  notes text,
  latitude numeric,
  longitude numeric
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_partner_id uuid;
BEGIN
  SELECT p.id INTO v_partner_id
  FROM public.partners p WHERE p.user_id = auth.uid();

  IF v_partner_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    so.id,
    so.client_name,
    so.client_phone,
    so.address,
    so.scheduled_date,
    so.category,
    so.service_type,
    so.commission_percentage,
    so.total,
    so.offer_expires_at,
    so.created_at,
    so.order_id,
    so.order_item_id,
    oi.item_name,
    oi.description AS item_description,
    o.notes,
    so.latitude,
    so.longitude
  FROM public.service_orders so
  LEFT JOIN public.order_items oi ON oi.id = so.order_item_id
  LEFT JOIN public.orders o ON o.id = so.order_id
  WHERE so.status = 'offered'
    AND so.offer_expires_at > now()
    AND v_partner_id = ANY(so.offered_to)
  ORDER BY so.offer_expires_at ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_partner_offers() TO authenticated;
