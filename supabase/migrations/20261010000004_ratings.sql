-- ============================================================
-- MIGRATION: Avaliações de serviços (estrelas + comentário)
-- e recálculo de média do parceiro
-- Data: 2026-10-10
-- ============================================================

-- RPC: cliente avalia o serviço concluído
CREATE OR REPLACE FUNCTION public.submit_service_rating(
  p_service_order_id uuid,
  p_rating integer,
  p_review text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
BEGIN
  IF p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Nota deve ser entre 1 e 5';
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'Serviço não encontrado';
  END IF;

  IF v_so.status <> 'completed' THEN
    RAISE EXCEPTION 'Apenas serviços concluídos podem ser avaliados';
  END IF;

  IF v_so.rated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Serviço já avaliado';
  END IF;

  -- Dono do pedido (quando vinculado a um pedido) ou o próprio cliente da OS
  IF v_so.order_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM orders o
      WHERE o.id = v_so.order_id AND o.user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Você não pode avaliar este serviço';
    END IF;
  END IF;

  UPDATE public.service_orders
  SET rating = p_rating,
      review = NULLIF(trim(p_review), ''),
      rated_at = now(),
      updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$;

-- Trigger: recalcula média do parceiro quando entra avaliação
CREATE OR REPLACE FUNCTION public.recalc_partner_rating()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_partner_id uuid;
BEGIN
  v_partner_id := COALESCE(NEW.accepted_by, NEW.partner_id);

  IF v_partner_id IS NULL OR NEW.rating IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.partners p SET
    average_rating = sub.avg_rating,
    total_ratings = sub.cnt
  FROM (
    SELECT ROUND(AVG(rating), 2) AS avg_rating, COUNT(*) AS cnt
    FROM public.service_orders
    WHERE COALESCE(accepted_by, partner_id) = v_partner_id
      AND rating IS NOT NULL
  ) sub
  WHERE p.id = v_partner_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_so_rating ON public.service_orders;
CREATE TRIGGER trg_so_rating
  AFTER UPDATE OF rating ON public.service_orders
  FOR EACH ROW
  WHEN (OLD.rating IS NULL AND NEW.rating IS NOT NULL)
  EXECUTE FUNCTION public.recalc_partner_rating();

-- Notificar parceiro quando avalia (via RPC já seta; aqui só garantimos in-app)
-- O insert de notificação é feito pelo front/rota após sucesso da RPC,
-- mas deixamos uma função auxiliar:
CREATE OR REPLACE FUNCTION public.notify_partner_rating(p_service_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_partner uuid;
BEGIN
  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  v_partner := COALESCE(v_so.accepted_by, v_so.partner_id);
  IF v_partner IS NULL OR v_so.rating IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id, data)
  VALUES (
    v_partner,
    'rating_received',
    'Você recebeu uma avaliação',
    'Nota: ' || v_so.rating || '/5' || CASE WHEN v_so.review IS NOT NULL THEN ' — "' || v_so.review || '"' ELSE '' END,
    p_service_order_id,
    jsonb_build_object('rating', v_so.rating)
  );
END;
$$;
