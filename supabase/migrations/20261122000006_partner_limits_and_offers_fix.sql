/*
 * Triggers de limite por plano + correção das RPCs de ofertas.
 *
 * Fonte única do plano: public.partner_subscriptions (status='active').
 * Não adiciona current_plan_id em partners (evita duplicação de estado).
 *
 * Idempotente — pode rodar várias vezes.
 */

-- ============================================================
-- 1. TRIGGER: validar limite de afiliados por ficha
--    Básico: 2 | Premium/Cortesia: -1 (ilimitado)
-- ============================================================
CREATE OR REPLACE FUNCTION public.validate_afiliados_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_max integer;
BEGIN
  -- Só valida em INSERT/UPDATE quando o array muda
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.afiliado_partner_ids IS DISTINCT FROM OLD.afiliado_partner_ids) THEN
    IF NEW.afiliado_partner_ids IS NULL OR array_length(NEW.afiliado_partner_ids, 1) = 0 THEN
      RETURN NEW;
    END IF;

    -- Busca max_afiliados_per_ficha do plano ativo do parceiro
    SELECT COALESCE(p.max_afiliados_per_ficha, 2) INTO v_max
    FROM public.partner_subscriptions s
    JOIN public.partner_plans p ON p.id = s.plan_id
    WHERE s.partner_id = NEW.partner_id
      AND s.status = 'active'
    ORDER BY s.created_at DESC
    LIMIT 1;

    -- Fallback: Básico (2)
    IF v_max IS NULL THEN
      v_max := 2;
    END IF;

    -- Ilimitado
    IF v_max < 0 THEN
      RETURN NEW;
    END IF;

    IF array_length(NEW.afiliado_partner_ids, 1) > v_max THEN
      RAISE EXCEPTION 'Máximo de % afiliados por ficha no seu plano', v_max
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_validate_afiliados_limit ON public.partner_fichas;
CREATE TRIGGER trg_validate_afiliados_limit
  BEFORE INSERT OR UPDATE ON public.partner_fichas
  FOR EACH ROW EXECUTE FUNCTION public.validate_afiliados_limit();

-- ============================================================
-- 2. TRIGGER: bloquear fotos na OS sem plano que permita
--    allows_photos = true só em Premium/Cortesia
-- ============================================================
CREATE OR REPLACE FUNCTION public.block_photos_without_plan()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_allows_photos boolean;
  v_accepted_by uuid;
BEGIN
  SELECT accepted_by INTO v_accepted_by
  FROM public.service_orders
  WHERE id = NEW.service_order_id;

  IF v_accepted_by IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT pp.allows_photos INTO v_allows_photos
  FROM public.partner_plans pp
  JOIN public.partner_subscriptions ps ON ps.plan_id = pp.id
  WHERE ps.partner_id = v_accepted_by
    AND ps.status = 'active'
  ORDER BY ps.created_at DESC
  LIMIT 1;

  -- Fallback: Básico não permite
  IF v_allows_photos IS NULL THEN
    v_allows_photos := false;
  END IF;

  IF NOT v_allows_photos THEN
    RAISE EXCEPTION 'Seu plano não permite adicionar fotos. Upgrade para Premium ou Cortesia.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_block_photos_without_plan ON public.service_order_photos;
CREATE TRIGGER trg_block_photos_without_plan
  BEFORE INSERT ON public.service_order_photos
  FOR EACH ROW EXECUTE FUNCTION public.block_photos_without_plan();

-- ============================================================
-- 3. RPC: get_partner_offers (CORRIGIDA)
--    - service_type vem de order_items (não de service_orders)
--    - usa LANGUAGE sql para evitar ambiguidade de colunas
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
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    so.id,
    so.client_name,
    so.client_phone,
    so.address,
    so.scheduled_date,
    so.category,
    oi.service_type,           -- CORRIGIDO: era so.service_type (inexistente)
    so.commission_percentage,
    so.total,
    so.offer_expires_at,
    so.created_at,
    so.order_id,
    so.order_item_id,
    oi.item_name,
    oi.problem_description AS item_description,
    o.notes,
    so.latitude,
    so.longitude
  FROM public.service_orders so
  LEFT JOIN public.order_items oi ON oi.id = so.order_item_id
  LEFT JOIN public.orders o ON o.id = so.order_id
  WHERE so.status = 'offered'
    AND so.offer_expires_at > now()
    AND (
      SELECT p.id FROM public.partners p WHERE p.user_id = auth.uid()
    ) = ANY(so.offered_to)
  ORDER BY so.offer_expires_at ASC;
$$;

GRANT EXECUTE ON FUNCTION public.get_partner_offers() TO authenticated;

-- ============================================================
-- 4. RPC: accept_service_offer (CORRIGIDA)
--    - remove notificação 'service_offer' de TODOS (incluindo quem aceitou)
--    - insere notificação 'offer_accepted' para quem aceitou
--    - insere 'service_update' para os outros parceiros
-- ============================================================
CREATE OR REPLACE FUNCTION public.accept_service_offer(
  p_service_order_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id uuid;
  v_updated int;
  v_so public.service_orders%ROWTYPE;
BEGIN
  SELECT p.id INTO v_partner_id
  FROM public.partners p WHERE p.user_id = auth.uid();

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'Parceiro não encontrado para o usuário atual';
  END IF;

  SELECT * INTO v_so
  FROM public.service_orders
  WHERE id = p_service_order_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_so.status <> 'offered' OR v_so.offer_expires_at <= now() OR v_partner_id <> ANY(v_so.offered_to) THEN
    RETURN false;
  END IF;

  UPDATE public.service_orders
     SET status = 'accepted',
         accepted_by = v_partner_id,
         accepted_at = now(),
         partner_id = v_partner_id,
         updated_at = now()
   WHERE id = p_service_order_id
     AND status = 'offered'
     AND offer_expires_at > now()
     AND v_partner_id = ANY(offered_to);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN RETURN false; END IF;

  -- Remove notificação 'service_offer' de TODOS
  DELETE FROM public.partner_notifications
  WHERE service_order_id = p_service_order_id
    AND type = 'service_offer';

  -- Confirmação para quem aceitou
  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id)
  VALUES (v_partner_id, 'offer_accepted', 'Oferta aceita', 'Você aceitou esta ordem de serviço.', p_service_order_id);

  -- Aviso para os outros parceiros que tinham a oferta
  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id)
  SELECT unnest(v_so.offered_to), 'service_update', 'Oferta encerrada', 'Outro parceiro aceitou esta ordem.', p_service_order_id
  FROM generate_series(1,1)
  WHERE unnest(v_so.offered_to) <> v_partner_id;

  RETURN true;
END $$;

GRANT EXECUTE ON FUNCTION public.accept_service_offer(uuid) TO authenticated;

-- ============================================================
-- 5. RPC: expire_service_offers (CORRIGIDA)
--    - marca como 'expired' e notifica todos
--    - chamada via cron job ou manual
-- ============================================================
CREATE OR REPLACE FUNCTION public.expire_service_offers()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer := 0;
  v_so public.service_orders%ROWTYPE;
BEGIN
  FOR v_so IN
    SELECT * FROM public.service_orders
    WHERE status = 'offered' AND offer_expires_at <= now()
  LOOP
    UPDATE public.service_orders
       SET status = 'expired', updated_at = now()
     WHERE id = v_so.id;

    -- Notifica todos que tinham a oferta
    INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id)
    SELECT unnest(v_so.offered_to), 'offer_expired', 'Oferta expirada', 'O tempo para aceitar esta ordem acabou.', v_so.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END $$;

GRANT EXECUTE ON FUNCTION public.expire_service_offers() TO authenticated;