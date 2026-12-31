-- ============================================================
-- Pagamentos manuais + MP no mesmo alvo (30/12)
--
-- Problema: os registros manuais ("recebido por fora") de
-- `register_so_payment` / `credit_order_item_payment` alteravam
-- `amount_paid` sem gravar evento no ledger `payment_events`. Quando o
-- webhook do Mercado Pago depois aprovava o restante, `record_payment_event`
-- derivava o saldo somente dos eventos e podia sobrescrever o valor pago
-- manualmente.
--
-- Correção:
-- 1. Cria `order_items.remaining_amount` (coluna já referida por
--    `so_sync_order_item` e por `record_payment_event`, mas ausente da
--    migration original) com backfill.
-- 2. Passa a gravar evento `approved` no ledger para pagamentos manuais.
-- 3. Quando a RPC recebe `p_mp_payment_id` (crédito síncrono de cartão/PIX
--    aprovado no /api/mercadopago/pay), grava o evento com chave derivada do
--    pagamento do MP; o webhook encontra o evento existente e não credita de
--    novo.
--
-- Depende de `20261201021526_pagamentos_regras_negocio.sql` (T2).
-- Idempotente.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. Coluna restante do item (antes inexistente no schema criado)
-- ------------------------------------------------------------
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS remaining_amount numeric(10,2);

UPDATE public.order_items
   SET remaining_amount = GREATEST(
     COALESCE(price, 0) * COALESCE(quantity, 1) - COALESCE(amount_paid, 0),
     0
   )
 WHERE remaining_amount IS NULL
    OR remaining_amount <> GREATEST(
     COALESCE(price, 0) * COALESCE(quantity, 1) - COALESCE(amount_paid, 0),
     0
   );

-- ------------------------------------------------------------
-- 2. Item de pedido: crédito manual/síncrono com evento no ledger
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.credit_order_item_payment(
  p_order_item_id integer,
  p_amount numeric,
  p_method text,
  p_mp_payment_id text DEFAULT NULL,
  p_note text DEFAULT 'Mercado Pago'
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.order_items%ROWTYPE;
  v_payments jsonb;
  v_total numeric;
  v_remaining numeric;
  v_credit numeric;
  v_new_paid numeric;
  v_new_remaining numeric;
  v_status text;
  v_event_id uuid;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'credit_order_item_payment: não autorizado';
  END IF;

  IF p_method IS NULL OR p_method NOT IN ('dinheiro', 'pix', 'cartao') THEN
    RAISE EXCEPTION 'credit_order_item_payment: método inválido (%)', p_method;
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Valor inválido');
  END IF;

  SELECT * INTO v_item FROM public.order_items WHERE id = p_order_item_id FOR UPDATE;

  IF v_item IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Item não encontrado');
  END IF;

  v_payments := COALESCE(v_item.payments, '[]'::jsonb);

  IF p_mp_payment_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_payments) AS elem
    WHERE jsonb_typeof(elem) = 'object'
      AND elem ->> 'mp_payment_id' = p_mp_payment_id
  ) THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already', true,
      'amount_paid', COALESCE(v_item.amount_paid, 0),
      'payment_status', v_item.payment_status
    );
  END IF;

  v_total := GREATEST(COALESCE(v_item.price, 0) * COALESCE(v_item.quantity, 1), 0);
  v_remaining := GREATEST(v_total - COALESCE(v_item.amount_paid, 0), 0);

  IF v_remaining <= 0 THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already', true,
      'amount_paid', COALESCE(v_item.amount_paid, 0),
      'payment_status', v_item.payment_status
    );
  END IF;

  v_credit := LEAST(p_amount, v_remaining);
  v_new_paid := COALESCE(v_item.amount_paid, 0) + v_credit;
  v_new_remaining := GREATEST(v_total - v_new_paid, 0);
  v_status := CASE WHEN v_new_paid >= v_total - 0.009 THEN 'pago' ELSE 'pago_parcial' END;

  v_payments := v_payments || jsonb_build_array(
    jsonb_build_object(
      'date', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'amount', v_credit,
      'method', p_method,
      'note', COALESCE(p_note, ''),
      'mp_payment_id', CASE WHEN p_mp_payment_id IS NULL THEN NULL ELSE p_mp_payment_id END
    )
  );

  UPDATE public.order_items SET
    payments = v_payments,
    amount_paid = v_new_paid,
    remaining_amount = v_new_remaining,
    payment_status = v_status,
    payment_method = p_method
  WHERE id = p_order_item_id;

  -- Evento no ledger. Para pagamento MP a chave é estável; o webhook
  -- encontra o evento e não aplica o mesmo crédito duas vezes.
  v_event_id := gen_random_uuid();
  INSERT INTO public.payment_events (
    provider, mp_payment_id, event_type, target_type, target_id,
    amount, external_event_key, payload, occurred_at
  ) VALUES (
    CASE
      WHEN p_mp_payment_id IS NOT NULL AND p_mp_payment_id <> '' THEN 'mercadopago'
      ELSE 'manual'
    END,
    COALESCE(NULLIF(p_mp_payment_id, ''), 'manual:' || v_event_id::text),
    'approved',
    'order_item',
    p_order_item_id::text,
    v_credit,
    CASE
      WHEN p_mp_payment_id IS NOT NULL AND p_mp_payment_id <> ''
        THEN 'mp:' || p_mp_payment_id || ':order_item:' || p_order_item_id::text || ':approved'
      ELSE 'manual:order_item:' || p_order_item_id::text || ':' || v_event_id::text
    END,
    jsonb_build_object('source', 'manual', 'payment_method', p_method),
    now()
  )
  ON CONFLICT (external_event_key) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'amount', v_credit,
    'amount_paid', v_new_paid,
    'payment_status', v_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.credit_order_item_payment(integer, numeric, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.credit_order_item_payment(integer, numeric, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.credit_order_item_payment(integer, numeric, text, text, text) TO authenticated;

-- ------------------------------------------------------------
-- 3. OS de serviço: registro manual também entra no ledger
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_so_payment(
  p_service_order_id uuid,
  p_amount numeric,
  p_method text,
  p_note text DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_new_amount_paid numeric;
  v_new_remaining numeric;
  v_new_payment_status text;
  v_payment_entry jsonb;
  v_event_id uuid;
  v_credit_applied numeric;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'register_so_payment: não autorizado';
  END IF;

  IF p_method IS NULL OR p_method NOT IN ('dinheiro', 'pix', 'cartao') THEN
    RAISE EXCEPTION 'register_so_payment: método inválido (%)', p_method;
  END IF;

  SELECT * INTO v_so FROM service_orders WHERE id = p_service_order_id FOR UPDATE;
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

  v_new_remaining := GREATEST(COALESCE(v_so.total, 0) - v_new_amount_paid, 0);

  -- Valor efetivamente creditado (não o valor pedido): se a OS já estava
  -- quase paga, o teto de v_new_amount_paid evita evento maior que o saldo.
  v_credit_applied := v_new_amount_paid - COALESCE(v_so.amount_paid, 0);

  UPDATE service_orders
  SET
    amount_paid = v_new_amount_paid,
    remaining_amount = v_new_remaining,
    payment_status = v_new_payment_status,
    payment_method = p_method,
    payments = COALESCE(payments, '[]'::jsonb) || v_payment_entry,
    updated_at = now()
  WHERE id = p_service_order_id;

  v_event_id := gen_random_uuid();
  INSERT INTO public.payment_events (
    provider, mp_payment_id, event_type, target_type, target_id,
    amount, external_event_key, payload, occurred_at
  ) VALUES (
    'manual',
    'manual:' || v_event_id::text,
    'approved',
    'service_order',
    p_service_order_id::text,
    v_credit_applied,
    'manual:service_order:' || p_service_order_id::text || ':' || v_event_id::text,
    jsonb_build_object('source', 'manual', 'payment_method', p_method),
    now()
  )
  ON CONFLICT (external_event_key) DO NOTHING;

  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.register_so_payment(uuid, numeric, text, text) IS
  'Registra pagamento manual (dinheiro/pix/cartão) em OS de serviço e grava evento aprovado no ledger para conciliação com Mercado Pago.';

COMMENT ON FUNCTION public.credit_order_item_payment(integer, numeric, text, text, text) IS
  'Credita item de pedido (manual ou crédito síncrono do MP), atualiza amount_paid/remaining_amount e grava evento aprovado no ledger.';

COMMIT;
