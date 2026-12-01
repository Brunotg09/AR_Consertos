/*
# Crédito idempotente de pagamento em `order_items` (Mercado Pago / dinheiro)

Cobrança real em qualquer item de pedido (produto ou serviço) sem OS vinculada:

1. Nova RPC `credit_order_item_payment(...)`:
   - SECURITY DEFINER — chamada pelo webhook/pagamento via `service_role`
     ou pelo admin autenticado (`is_admin()`).
   - Idempotência atômica: o `FOR UPDATE` + checagem de `mp_payment_id`
     dentro do mesmo transação evita a corrida "rota aplicou + webhook reenviou"
     (duplo crédito).
   - Limita o crédito ao restante do item (`price * quantity - amount_paid`).
   - `amount_paid >= total` → `payment_status = 'pago'`, senão `'pago_parcial'`.
   - Registra cada recebimento no `jsonb payments` com `mp_payment_id`
     (ou `null` para dinheiro presencial).

2. Dispara `on_cancel_or_delete_item` / `trg_enforce_order_item_price`
   normalmente (nenhuma alteração de preço/estoque aqui).

Método aceito: apenas os valores do CHECK de `order_items.payment_method`
('dinheiro', 'pix', 'cartao').

Observação: `order_items` NÃO tem `updated_at` — não tentar gravar essa coluna.
*/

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
  v_status text;
BEGIN
  -- Autorização: sistema (service_role) ou admin.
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

  -- Idempotência: este pagamento já foi creditado neste item?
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

  -- Nunca credita além do restante do item.
  v_credit := LEAST(p_amount, v_remaining);
  v_new_paid := COALESCE(v_item.amount_paid, 0) + v_credit;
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
    payment_status = v_status,
    payment_method = p_method
  WHERE id = p_order_item_id;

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
