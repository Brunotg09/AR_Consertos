-- ============================================================
-- record_payment_event — RPC do ledger (T3)
--
-- Depende de 20261201021526_pagamentos_regras_negocio.sql (T2).
-- APLICAÇÃO MANUAL (homologação primeiro). Idempotente: CREATE OR
-- REPLACE com a mesma assinatura + ADD COLUMN IF NOT EXISTS.
--
-- Decisões de implementação:
-- * SECURITY INVOKER (como pede o plano): quem chama é o service_role,
--   que tem todos os privilégios necessários. Uma chamada autenticada
--   nem chega a executar (EXECUTE revogado) e, se executasse, não teria
--   INSERT no ledger — não há escalada de privilégio.
-- * O saldo do alvo é SEMPRE derivado dos eventos (approved - refunded
--   - chargeback, limitado a [0, total]), nunca do payload do MP.
-- * Reenvio por external_event_key ou refund_id devolve o evento
--   existente sem reaplicar efeito algum.
-- * split_recovery_amount é gravado no próprio INSERT (o ledger é
--   append-only, nada de UPDATE posterior).
-- ============================================================

BEGIN;

-- payment_intents passa a guardar o saldo derivado do alvo
ALTER TABLE public.payment_intents
  ADD COLUMN IF NOT EXISTS amount_paid numeric(12,2) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.record_payment_event(
  p_provider text,
  p_mp_payment_id text,
  p_event_type text,
  p_target_type text,
  p_target_id text,
  p_amount numeric,
  p_external_event_key text,
  p_refund_id text DEFAULT NULL,
  p_payload jsonb DEFAULT '{}'::jsonb
) RETURNS public.payment_events
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_event public.payment_events;
  v_sub public.partner_subscriptions;
  v_approved numeric := 0;
  v_reversed numeric := 0;
  v_total numeric := 0;
  v_balance numeric := 0;
  v_state text;
  v_team_total numeric := 0;
  v_split_recovery numeric := 0;
  v_method text;
BEGIN
  -- 1. Idempotência: mesma chave externa ou mesmo reembolso → devolve o
  --    evento já gravado, SEM reaplicar efeito.
  SELECT * INTO v_event
  FROM public.payment_events
  WHERE external_event_key = p_external_event_key;
  IF FOUND THEN RETURN v_event; END IF;

  IF p_refund_id IS NOT NULL THEN
    SELECT * INTO v_event
    FROM public.payment_events
    WHERE refund_id = p_refund_id;
    IF FOUND THEN RETURN v_event; END IF;
  END IF;

  -- 1b. Mesmo PAGAMENTO aprovado com outra chave (o MP reenviou com outro
  --     notification id ou o payload/timestamp mudou): o contador de
  --     promoção e o saldo contam pagamentos distintos, não avisos.
  IF p_event_type = 'approved' AND NULLIF(p_mp_payment_id, '') IS NOT NULL THEN
    SELECT * INTO v_event
    FROM public.payment_events
    WHERE target_type = p_target_type
      AND target_id = p_target_id
      AND mp_payment_id = p_mp_payment_id
      AND event_type = 'approved';
    IF FOUND THEN RETURN v_event; END IF;
  END IF;

  -- 2. Validações
  IF p_event_type NOT IN ('approved', 'rejected', 'refunded', 'chargeback') THEN
    RAISE EXCEPTION 'event_type inválido: %', p_event_type;
  END IF;
  IF p_target_type NOT IN ('order_item', 'order', 'service_order', 'partner_subscription') THEN
    RAISE EXCEPTION 'target_type inválido: %', p_target_type;
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'amount não pode ser negativo';
  END IF;

  -- 3. Split a conciliar (sem débito automático): parcela proporcional do
  --    valor revertido que tinha ido para a equipe da OS.
  IF p_event_type IN ('refunded', 'chargeback') AND p_target_type = 'service_order' THEN
    SELECT COALESCE(so.total, 0),
           COALESCE((
             SELECT sum(m.value)
             FROM public.service_team_members m
             WHERE m.service_order_id = so.id AND m.role = 'member'
           ), 0)
      INTO v_total, v_team_total
    FROM public.service_orders so
    WHERE so.id = p_target_id::uuid;

    IF v_total > 0 AND v_team_total > 0 THEN
      v_split_recovery := round(LEAST(v_team_total * (p_amount / v_total), p_amount), 2);
    END IF;
  END IF;

  -- 4. Grava o evento. ON CONFLICT protege a corrida entre duas chamadas
  --    com a mesma chave: quem perde devolve a linha vencedora.
  INSERT INTO public.payment_events (
    provider, mp_payment_id, event_type, target_type, target_id,
    amount, external_event_key, refund_id, payload, occurred_at,
    split_recovery_amount
  ) VALUES (
    COALESCE(NULLIF(p_provider, ''), 'mercadopago'),
    COALESCE(NULLIF(p_mp_payment_id, ''), 'event:' || p_external_event_key),
    p_event_type, p_target_type, p_target_id,
    p_amount, p_external_event_key, p_refund_id,
    COALESCE(p_payload, '{}'::jsonb), now(),
    v_split_recovery
  )
  ON CONFLICT (external_event_key) DO NOTHING
  RETURNING * INTO v_event;

  IF NOT FOUND THEN
    SELECT * INTO v_event
    FROM public.payment_events
    WHERE external_event_key = p_external_event_key;
    RETURN v_event;
  END IF;

  -- 5. Saldo derivado do alvo (somente eventos do próprio alvo)
  SELECT COALESCE(sum(amount) FILTER (WHERE event_type = 'approved'), 0),
         COALESCE(sum(amount) FILTER (WHERE event_type IN ('refunded', 'chargeback')), 0)
    INTO v_approved, v_reversed
  FROM public.payment_events
  WHERE target_type = p_target_type
    AND target_id = p_target_id;

  -- 6. Efeitos por alvo
  IF p_target_type = 'service_order' THEN
    SELECT COALESCE(total, 0) INTO v_total
    FROM public.service_orders WHERE id = p_target_id::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'OS não encontrada: %', p_target_id;
    END IF;

    v_balance := GREATEST(LEAST(v_approved - v_reversed, v_total), 0);
    v_state := CASE
      WHEN v_balance <= 0 AND v_reversed > 0 THEN 'refunded'
      WHEN v_balance <= 0 THEN 'pending'
      WHEN v_balance >= v_total THEN 'paid'
      ELSE 'partial' END;

    -- service_orders usa inglês; o trigger so_sync_order_item propaga
    -- para order_items já em português.
    UPDATE public.service_orders SET
      amount_paid = v_balance,
      remaining_amount = GREATEST(v_total - v_balance, 0),
      payment_status = v_state
    WHERE id = p_target_id::uuid
      AND (amount_paid IS DISTINCT FROM v_balance
           OR payment_status IS DISTINCT FROM v_state);

    -- Compatibilidade com o caminho atual de histórico
    IF p_event_type = 'approved' THEN
      v_method := CASE
        WHEN p_payload->>'payment_method' IN ('pix', 'debit_card', 'credit_card')
          THEN p_payload->>'payment_method'
        ELSE 'pix' END;

      INSERT INTO public.payment_history (
        service_order_id, amount, payment_method, mp_payment_id, status, paid_at
      )
      SELECT p_target_id::uuid, p_amount, v_method,
             NULLIF(p_mp_payment_id, ''), 'approved', now()
      WHERE NOT EXISTS (
        SELECT 1 FROM public.payment_history h
        WHERE h.mp_payment_id = p_mp_payment_id AND h.status = 'approved'
      );
    END IF;

  ELSIF p_target_type = 'order_item' THEN
    -- total da linha = price * quantity (mesma fórmula de credit_order_item_payment)
    SELECT GREATEST(COALESCE(price, 0) * COALESCE(quantity, 1), 0)
      INTO v_total
    FROM public.order_items WHERE id = p_target_id::integer;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Item não encontrado: %', p_target_id;
    END IF;

    v_balance := GREATEST(LEAST(v_approved - v_reversed, v_total), 0);

    UPDATE public.order_items SET
      amount_paid = v_balance,
      remaining_amount = GREATEST(v_total - v_balance, 0),
      payment_status = CASE
        WHEN v_balance <= 0 AND v_reversed > 0 THEN 'cancelado'
        WHEN v_balance <= 0 THEN 'pendente'
        WHEN v_balance >= v_total THEN 'pago'
        ELSE 'pago_parcial' END
    WHERE id = p_target_id::integer;

  ELSIF p_target_type = 'partner_subscription' THEN
    SELECT * INTO v_sub
    FROM public.partner_subscriptions
    WHERE id = p_target_id::uuid
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Assinatura não encontrada: %', p_target_id;
    END IF;

    IF p_event_type = 'approved' THEN
      -- Regra T1/T7: só approved distinto conta promoção, e a reativação é
      -- automática APENAS dentro da carência (spec 4.4.3) — depois do
      -- prazo, quem paga tarde não volta sozinho para o Premium.
      -- O valor no MP NÃO muda aqui: mp_transaction_amount só é
      -- atualizado após o PUT confirmado (T6).
      IF v_sub.status IN ('active', 'pending')
         OR (v_sub.status = 'grace_period'
             AND (v_sub.grace_ends_at IS NULL OR v_sub.grace_ends_at >= now())) THEN
        UPDATE public.partner_subscriptions SET
          promo_payments_count = v_sub.promo_payments_count + 1,
          price_transition_pending = (v_sub.promo_payments_count + 1) >= 4,
          current_period_start = now(),
          current_period_end = now() + interval '1 month',
          grace_ends_at = NULL,
          status = CASE
            WHEN v_sub.status IN ('grace_period', 'pending') THEN 'active'
            ELSE v_sub.status END,
          mp_last_payment_at = now(),
          updated_at = now()
        WHERE id = v_sub.id;
      ELSE
        -- Downgraded/encerrado ou carência já vencida: o pagamento vale
        -- como saldo no ledger, mas não reativa plano nem consome promoção
        -- (reativação pós-downgrade = nova assinatura, spec 4.4.6).
        UPDATE public.partner_subscriptions SET
          mp_last_payment_at = now(),
          updated_at = now()
        WHERE id = v_sub.id;
      END IF;

    ELSIF p_event_type = 'rejected' THEN
      -- Abre carência de 7 dias; a PRIMEIRA data-limite é preservada.
      -- 'paused' fica de fora: quem já foi rebaixado não volta à carência.
      IF v_sub.status IN ('active', 'grace_period', 'pending') THEN
        UPDATE public.partner_subscriptions SET
          grace_ends_at = COALESCE(v_sub.grace_ends_at, now() + interval '7 days'),
          status = 'grace_period',
          updated_at = now()
        WHERE id = v_sub.id;

        IF v_sub.grace_ends_at IS NULL AND v_sub.status <> 'grace_period' THEN
          INSERT INTO public.partner_notifications (partner_id, type, title, message, data)
          VALUES (v_sub.partner_id, 'payment_overdue', 'Assinatura em carência',
            'Houve uma pendência de pagamento. Você tem 7 dias para regularizar antes do downgrade.',
            jsonb_build_object('subscription_id', v_sub.id, 'payment_id', p_mp_payment_id,
                               'grace_ends_at', now() + interval '7 days'));
        END IF;
      END IF;
    END IF;
    -- refunded/chargeback na assinatura: o downgrade e a pausa remota são
    -- tratados pelo fluxo de chargeback (T9), que chama esta RPC depois.
  END IF;
  -- target_type = 'order': o evento fica no ledger; o estado do pedido é
  -- derivado dos itens, não há coluna própria a atualizar.

  -- 7. Intenções do alvo acompanham o saldo derivado
  IF p_target_type IN ('order_item', 'order', 'service_order') THEN
    UPDATE public.payment_intents SET
      amount_paid = v_balance,
      status = CASE
        WHEN p_event_type = 'chargeback' THEN 'chargeback'
        WHEN v_balance <= 0 AND v_reversed > 0 THEN 'refunded'
        WHEN v_reversed > 0 AND v_balance > 0 THEN 'partially_refunded'
        WHEN v_balance >= v_total AND v_total > 0 THEN 'approved'
        ELSE status END,
      updated_at = now()
    WHERE target_type = p_target_type
      AND target_id = p_target_id
      AND (NULLIF(p_mp_payment_id, '') IS NULL OR mp_payment_id = p_mp_payment_id);
  END IF;

  RETURN v_event;
END;
$$;

-- Somente o servidor grava no ledger (webhook, reembolso admin, cron).
REVOKE ALL ON FUNCTION public.record_payment_event(text, text, text, text, text, numeric, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_payment_event(text, text, text, text, text, numeric, text, text, jsonb)
  TO service_role;

COMMENT ON FUNCTION public.record_payment_event(text, text, text, text, text, numeric, text, text, jsonb) IS
  'Ledger de pagamentos: idempotente por external_event_key/refund_id, deriva saldo do alvo (approved - refunded - chargeback) e aplica as regras de assinatura (promoção, carência, transição de preço). Somente service_role.';

COMMIT;
