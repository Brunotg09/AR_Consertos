-- ============================================================
-- MIGRATION: accept_service_offer sem notificação para si mesmo
-- Data: 2026-11-27
--
-- Ao aceitar, a função inseria para o PRÓPRIO parceiro que aceitou:
--   'offer_accepted' / "Oferta aceita — Você aceitou esta ordem de serviço."
--
-- Isso era redundante (ele acabou de aceitar e a OS já aparece na lista
-- dele) e ainda deixava o badge do sino com "1" não lida depois do aceite.
--
-- A função continua:
--   * apagando as notificações 'service_offer' de TODOS os alvos
--     (a oferta deixa de aparecer para os demais);
--   * avisando os OUTROS parceiros que tinham a oferta
--     ('service_update' / "Oferta encerrada").
--
-- Limpa também as notificações 'offer_accepted' já existentes.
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

  -- Remove a notificação de oferta de TODOS (inclusive de quem aceitou):
  -- a oferta some da aba Ofertas dos demais parceiros.
  DELETE FROM public.partner_notifications
  WHERE service_order_id = p_service_order_id
    AND type = 'service_offer';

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

-- Limpa o histórico de notificações "você aceitou" (redundantes)
DELETE FROM public.partner_notifications WHERE type = 'offer_accepted';
