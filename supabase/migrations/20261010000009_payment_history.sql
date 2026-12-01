-- ============================================================
-- MIGRATION: payment_history (histórico de pagamentos por OS)
-- Data: 2026-10-10
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payment_history (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id uuid NOT NULL REFERENCES public.service_orders(id) ON DELETE CASCADE,
  amount           numeric(10,2) NOT NULL CHECK (amount > 0),
  payment_method   text NOT NULL CHECK (payment_method IN ('pix', 'debit_card', 'credit_card')),
  mp_payment_id    text,
  status           text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'approved', 'rejected', 'refunded')),
  paid_at          timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_history_service_order_id
  ON public.payment_history(service_order_id);
CREATE INDEX IF NOT EXISTS idx_payment_history_mp_payment_id
  ON public.payment_history(mp_payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_history_status
  ON public.payment_history(status);

ALTER TABLE public.payment_history ENABLE ROW LEVEL SECURITY;

-- Admin vê tudo
CREATE POLICY "admin_full_access_payment_history" ON public.payment_history
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Cliente vê pagamentos das suas OSs
CREATE POLICY "client_select_own_payment_history" ON public.payment_history
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.service_orders so
      JOIN public.orders o ON o.id = so.order_id
      WHERE so.id = payment_history.service_order_id
        AND o.user_id = auth.uid()
    )
  );

-- Parceiro vê pagamentos das OSs que aceitou
CREATE POLICY "partner_select_own_payment_history" ON public.payment_history
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.service_orders so
      WHERE so.id = payment_history.service_order_id
        AND so.accepted_by IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
    )
  );

-- RPC: aplicar pagamento aprovado (usada pelo webhook)
CREATE OR REPLACE FUNCTION public.apply_so_payment(
  p_service_order_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_mp_payment_id text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_new_paid numeric;
  v_new_remaining numeric;
BEGIN
  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  -- Idempotência: ignora se este pagamento já foi processado
  IF p_mp_payment_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.payment_history
    WHERE mp_payment_id = p_mp_payment_id AND status = 'approved'
  ) THEN
    RETURN true;
  END IF;

  INSERT INTO public.payment_history (service_order_id, amount, payment_method, mp_payment_id, status, paid_at)
  VALUES (p_service_order_id, p_amount, p_payment_method, p_mp_payment_id, 'approved', now());

  v_new_paid := COALESCE(v_so.amount_paid, 0) + p_amount;
  v_new_remaining := GREATEST(COALESCE(v_so.total, 0) - v_new_paid, 0);

  UPDATE public.service_orders SET
    amount_paid = v_new_paid,
    remaining_amount = v_new_remaining,
    payment_method = p_payment_method,
    payment_status = CASE WHEN v_new_remaining <= 0 THEN 'paid' ELSE 'partial' END,
    mp_payment_ids = CASE
      WHEN p_mp_payment_id IS NULL THEN mp_payment_ids
      ELSE COALESCE(mp_payment_ids, '{}') || p_mp_payment_id
    END,
    paid_at = CASE WHEN v_new_remaining <= 0 THEN now() ELSE paid_at END,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$;

-- Notificar parceiro de pagamento recebido
CREATE OR REPLACE FUNCTION public.notify_payment_received(p_service_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_partner uuid;
BEGIN
  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  v_partner := COALESCE(v_so.accepted_by, v_so.partner_id);
  IF v_partner IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id, data)
  VALUES (
    v_partner,
    'payment_registered',
    'Pagamento registrado',
    'Pagamento de R$ ' || COALESCE(v_so.amount_paid, 0)::text || ' recebido.',
    p_service_order_id,
    jsonb_build_object('amount', v_so.amount_paid, 'status', v_so.payment_status)
  );
END;
$$;
