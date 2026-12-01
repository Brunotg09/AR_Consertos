-- ============================================================
-- MIGRATION: Pagamentos de OS — status em inglês e coluna inexistente
-- Data: 2026-11-29
-- Descrição:
--   Dois erros ao registrar pagamento em service_orders:
--   1) `service_orders_payment_status_check` só aceita
--      ('pending', 'partial', 'paid', 'refunded'), mas
--      `register_so_payment` gravava 'pago' / 'pago_parcial' / 'pendente'.
--   2) `paid_at` existe apenas em `payment_history` — tanto
--      `register_so_payment` quanto `apply_so_payment` tentavam gravar
--      `paid_at` em `service_orders`, causando
--      "column \"paid_at\" does not exist".
--
--   Correção: ambas as funções agora usam os valores do CHECK e só
--   escrevem colunas existentes (amount_paid, remaining_amount,
--   payment_method, payment_status, payments, mp_payment_ids, updated_at).
-- ============================================================

-- 1) Pagamento manual (dinheiro/PIX/cartão) feito pelo admin/parceiro
CREATE OR REPLACE FUNCTION public.register_so_payment(
  p_service_order_id uuid,
  p_amount numeric,
  p_method text,
  p_note text DEFAULT NULL
) RETURNS boolean AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_new_amount_paid numeric;
  v_new_payment_status text;
  v_payment_entry jsonb;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'register_so_payment: não autorizado';
  END IF;

  SELECT * INTO v_so FROM service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor do pagamento deve ser maior que zero';
  END IF;

  v_payment_entry := jsonb_build_object(
    'date', now()::text,
    'amount', p_amount,
    'method', p_method,
    'note', p_note
  );

  v_new_amount_paid := COALESCE(v_so.amount_paid, 0) + p_amount;

  IF v_new_amount_paid >= COALESCE(v_so.total, 0) AND COALESCE(v_so.total, 0) > 0 THEN
    v_new_payment_status := 'paid';
    v_new_amount_paid := COALESCE(v_so.total, 0);
  ELSIF v_new_amount_paid > 0 THEN
    v_new_payment_status := 'partial';
  ELSE
    v_new_payment_status := 'pending';
  END IF;

  UPDATE service_orders
  SET
    amount_paid = v_new_amount_paid,
    remaining_amount = GREATEST(COALESCE(v_so.total, 0) - v_new_amount_paid, 0),
    payment_status = v_new_payment_status,
    payment_method = p_method,
    payments = COALESCE(payments, '[]'::jsonb) || v_payment_entry,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 2) Crédito de pagamento do Mercado Pago (webhook / rota /pay)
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
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'apply_so_payment: não autorizado';
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  -- Idempotência: já existe pagamento aprovado com esse mp_payment_id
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
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$;
