-- ============================================================
-- MIGRATION: Corrige accept_service_offer (SRF em WHERE)
-- Data: 2026-11-27
--
-- BUG (pré-existente, vem de 20261122000006 linha 225-227):
--   INSERT ... SELECT unnest(v_so.offered_to), ...
--   FROM generate_series(1,1)
--   WHERE unnest(v_so.offered_to) <> v_partner_id;
--
-- O Postgres NÃO aceita set-returning function (unnest) dentro de
-- WHERE -> erro 0A000 "set-returning functions are not allowed in WHERE".
-- Como a função é executada numa transação, o UPDATE de status='accepted'
-- era revertido junto -> o parceiro nunca conseguia aceitar a oferta e
-- recebia o toast genérico "Este serviço já foi aceito por outro parceiro".
--
-- CORREÇÃO: usar o padrão correto -> SRF no FROM com alias,
-- filtrando pelo alias da coluna.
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

  IF v_so.status <> 'offered'
     OR v_so.offer_expires_at <= now()
     OR v_partner_id <> ANY(v_so.offered_to) THEN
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

  -- Aviso para os OUTROS parceiros que tinham a oferta
  -- (SRF no FROM com alias; NUNCA dentro do WHERE)
  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id)
  SELECT t.pid,
         'service_update',
         'Oferta encerrada',
         'Outro parceiro aceitou esta ordem.',
         p_service_order_id
  FROM unnest(v_so.offered_to) AS t(pid)
  WHERE t.pid <> v_partner_id;

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.accept_service_offer(uuid) TO authenticated;
