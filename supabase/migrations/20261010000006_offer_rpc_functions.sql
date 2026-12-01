-- ============================================================
-- MIGRATION: RPCs do modo corrida (ofertas de serviço)
-- Data: 2026-10-10
-- ============================================================

-- 1. Criar oferta (admin) — primeiro a aceitar fica com o serviço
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
    AND status IN ('pending', 'expired');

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

-- 2. Aceitar oferta (parceiro) — first come, first served (atômico)
CREATE OR REPLACE FUNCTION public.accept_service_offer(
  p_service_order_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_partner_id uuid;
  v_updated int;
BEGIN
  SELECT id INTO v_partner_id
  FROM public.partners WHERE user_id = auth.uid();

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'Parceiro não encontrado para o usuário atual';
  END IF;

  UPDATE public.service_orders SET
    status = 'accepted',
    accepted_by = v_partner_id,
    accepted_at = now(),
    partner_id = v_partner_id,
    updated_at = now()
  WHERE id = p_service_order_id
    AND status = 'offered'
    AND offer_expires_at > now()
    AND v_partner_id = ANY(offered_to);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RETURN false;
  END IF;

  -- Remove notificações de oferta dos demais parceiros
  DELETE FROM public.partner_notifications
  WHERE service_order_id = p_service_order_id
    AND type = 'service_offer'
    AND partner_id <> v_partner_id;

  -- Confirmação para quem aceitou
  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id)
  VALUES (v_partner_id, 'offer_accepted', 'Serviço aceito!',
          'Você aceitou o serviço. Acesse os detalhes.', p_service_order_id);

  RETURN true;
END;
$$;

-- 3. Expirar ofertas vencidas (pg_cron ou chamada manual)
CREATE OR REPLACE FUNCTION public.expire_service_offers()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_count int := 0;
  v_so RECORD;
BEGIN
  FOR v_so IN
    SELECT id FROM public.service_orders
    WHERE status = 'offered' AND offer_expires_at < now()
  LOOP
    UPDATE public.service_orders SET
      status = 'expired',
      offered_to = NULL,
      offered_at = NULL,
      offer_expires_at = NULL,
      updated_at = now()
    WHERE id = v_so.id;

    -- Notificar admin (via notificação genérica; admin não tem tabela própria —
    -- usar notificação para todos os admins via user_private)
    INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id, data)
    SELECT p.id, 'offer_expired', 'Oferta expirada!',
           'Nenhum parceiro aceitou o serviço a tempo.', v_so.id,
           jsonb_build_object('action', 'reoffer')
    FROM public.partners p
    WHERE false; -- placeholder: admin não recebe via partner_notifications

    -- Notificar parceiros que receberam a oferta que expirou
    INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id)
    SELECT unnest(offered_to), 'offer_expired', 'Oferta expirada',
           'Uma oferta de serviço expirou sem aceite.', v_so.id
    FROM public.service_orders WHERE id = v_so.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

-- 4. Listar ofertas disponíveis para o parceiro logado
CREATE OR REPLACE FUNCTION public.get_partner_offers()
RETURNS TABLE (
  id uuid,
  client_name text,
  address text,
  scheduled_date timestamptz,
  category text,
  commission_percentage numeric,
  total numeric,
  offer_expires_at timestamptz,
  created_at timestamptz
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
    so.address,
    so.scheduled_date,
    so.category,
    so.commission_percentage,
    so.total,
    so.offer_expires_at,
    so.created_at
  FROM public.service_orders so
  WHERE so.status = 'offered'
    AND so.offer_expires_at > now()
    AND v_partner_id = ANY(so.offered_to)
  ORDER BY so.offer_expires_at ASC;
END;
$$;

-- 5. Ranking de parceiros
CREATE OR REPLACE FUNCTION public.get_partner_ranking()
RETURNS TABLE (
  partner_id uuid,
  full_name text,
  photo_url text,
  total_services bigint,
  average_rating numeric,
  ranking_position bigint
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  RETURN QUERY
  WITH stats AS (
    SELECT
      p.id,
      p.full_name,
      p.photo_url,
      COALESCE(r.cnt, 0) AS completed_count,
      COALESCE(p.average_rating, 0) AS avg_rating
    FROM public.partners p
    LEFT JOIN (
      SELECT COALESCE(accepted_by, partner_id) AS pid, COUNT(*) AS cnt
      FROM public.service_orders
      WHERE status = 'completed'
      GROUP BY 1
    ) r ON r.pid = p.id
    WHERE p.active = true
  )
  SELECT
    s.id,
    s.full_name,
    s.photo_url,
    s.completed_count,
    s.avg_rating,
    ROW_NUMBER() OVER (ORDER BY s.completed_count DESC, s.avg_rating DESC)
  FROM stats s;
END;
$$;

-- 6. Ganhos do parceiro
CREATE OR REPLACE FUNCTION public.get_partner_earnings(
  p_partner_id uuid,
  p_start_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL
)
RETURNS TABLE (
  service_date timestamptz,
  service_name text,
  total_value numeric,
  commission_percentage numeric,
  partner_earnings numeric,
  payment_status text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  RETURN QUERY
  SELECT
    so.completed_at,
    COALESCE(so.category, 'Serviço'),
    so.total,
    so.commission_percentage,
    so.partner_value,
    so.payment_status
  FROM public.service_orders so
  WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
    AND so.status = 'completed'
    AND (p_start_date IS NULL OR so.completed_at::date >= p_start_date)
    AND (p_end_date IS NULL OR so.completed_at::date <= p_end_date)
  ORDER BY so.completed_at DESC;
END;
$$;

-- 7. Notificações do parceiro
CREATE OR REPLACE FUNCTION public.get_partner_notifications(
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  id uuid,
  type text,
  title text,
  message text,
  service_order_id uuid,
  data jsonb,
  is_read boolean,
  created_at timestamptz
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
    n.id, n.type, n.title, n.message,
    n.service_order_id, n.data, n.is_read, n.created_at
  FROM public.partner_notifications n
  WHERE n.partner_id = v_partner_id
  ORDER BY n.created_at DESC
  LIMIT p_limit;
END;
$$;

-- 8. Marcar notificação como lida
CREATE OR REPLACE FUNCTION public.mark_notification_read(p_notification_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  UPDATE public.partner_notifications
  SET is_read = true, read_at = now()
  WHERE id = p_notification_id
    AND partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid());
  RETURN FOUND;
END;
$$;

-- 9. Iniciar serviço (parceiro)
CREATE OR REPLACE FUNCTION public.start_service_offer(
  p_service_order_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_partner_id uuid;
BEGIN
  SELECT id INTO v_partner_id
  FROM public.partners WHERE user_id = auth.uid();

  UPDATE public.service_orders SET
    status = 'in_progress',
    started_at = now(),
    updated_at = now()
  WHERE id = p_service_order_id
    AND status = 'accepted'
    AND accepted_by = v_partner_id;

  RETURN FOUND;
END;
$$;

-- 10. Concluir serviço do modo corrida (validações de evidência)
CREATE OR REPLACE FUNCTION public.complete_partner_service(
  p_service_order_id uuid,
  p_technical_report text,
  p_before_photos text[],
  p_after_photos text[],
  p_signature_url text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_partner_id uuid;
BEGIN
  SELECT id INTO v_partner_id
  FROM public.partners WHERE user_id = auth.uid();

  IF p_technical_report IS NULL OR trim(p_technical_report) = '' THEN
    RAISE EXCEPTION 'Relatório técnico é obrigatório';
  END IF;
  IF p_before_photos IS NULL OR array_length(p_before_photos, 1) < 1 THEN
    RAISE EXCEPTION 'É obrigatório pelo menos 1 foto ANTES';
  END IF;
  IF p_after_photos IS NULL OR array_length(p_after_photos, 1) < 1 THEN
    RAISE EXCEPTION 'É obrigatório pelo menos 1 foto DEPOIS';
  END IF;
  IF p_signature_url IS NULL OR trim(p_signature_url) = '' THEN
    RAISE EXCEPTION 'Assinatura do cliente é obrigatória';
  END IF;

  UPDATE public.service_orders SET
    status = 'completed',
    technical_report = p_technical_report,
    before_photos = p_before_photos,
    after_photos = p_after_photos,
    signature_url = p_signature_url,
    completed_at = now(),
    updated_at = now()
  WHERE id = p_service_order_id
    AND status = 'in_progress'
    AND accepted_by = v_partner_id;

  RETURN FOUND;
END;
$$;

-- 11. Cancelar serviço aceito pelo parceiro
CREATE OR REPLACE FUNCTION public.cancel_partner_service(
  p_service_order_id uuid,
  p_reason text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_partner_id uuid;
BEGIN
  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RAISE EXCEPTION 'Justificativa é obrigatória';
  END IF;

  SELECT id INTO v_partner_id
  FROM public.partners WHERE user_id = auth.uid();

  UPDATE public.service_orders SET
    status = 'cancelled',
    cancellation_reason = p_reason,
    cancelled_at = now(),
    updated_at = now()
  WHERE id = p_service_order_id
    AND status IN ('accepted', 'in_progress')
    AND accepted_by = v_partner_id;

  RETURN FOUND;
END;
$$;

-- 12. Criar OS oferecida a partir de um item de pedido (admin)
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
    v_address, COALESCE(p_scheduled_date, now()), 'offered', p_total, p_total
  ) RETURNING id INTO v_so_id;

  -- Vincular item
  UPDATE public.order_items
  SET service_order_id = v_so_id
  WHERE id = p_order_item_id;

  RETURN v_so_id;
END;
$$;

-- 13. Agendar expiração via pg_cron (se disponível)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('expire-offers', '*/15 * * * *',
      $cron$SELECT public.expire_service_offers()$cron$);
  END IF;
END $$;
