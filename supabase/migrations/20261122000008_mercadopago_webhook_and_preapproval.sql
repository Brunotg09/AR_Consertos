/*
 * Mercado Pago — Preapproval (assinatura) + Webhook
 * Tabelas de log e RPCs para processar eventos do MP.
 * Idempotente.
 */

-- ============================================================
-- 1. Log de eventos do webhook (auditoria)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.mercadopago_webhook_logs (
  id              bigserial PRIMARY KEY,
  event_type      text NOT NULL,
  resource_id     text NOT NULL,
  resource_type   text,          -- preapproval, payment, etc.
  payload         jsonb NOT NULL,
  processed       boolean NOT NULL DEFAULT false,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mp_webhook_logs_resource
  ON public.mercadopago_webhook_logs (resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_mp_webhook_logs_processed
  ON public.mercadopago_webhook_logs (processed) WHERE NOT processed;

ALTER TABLE public.mercadopago_webhook_logs ENABLE ROW LEVEL SECURITY;

-- Admin vê tudo
DROP POLICY IF EXISTS "admin_all_mp_webhook_logs" ON public.mercadopago_webhook_logs;
CREATE POLICY "admin_all_mp_webhook_logs" ON public.mercadopago_webhook_logs
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ============================================================
-- 2. Colunas extras em partner_subscriptions para MP
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'partner_subscriptions' AND column_name = 'mp_status'
  ) THEN
    ALTER TABLE public.partner_subscriptions ADD COLUMN mp_status text;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'partner_subscriptions' AND column_name = 'mp_last_payment_at'
  ) THEN
    ALTER TABLE public.partner_subscriptions ADD COLUMN mp_last_payment_at timestamptz;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'partner_subscriptions' AND column_name = 'mp_payment_count'
  ) THEN
    ALTER TABLE public.partner_subscriptions ADD COLUMN mp_payment_count integer DEFAULT 0;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'partner_subscriptions' AND column_name = 'promo_applied'
  ) THEN
    ALTER TABLE public.partner_subscriptions ADD COLUMN promo_applied boolean DEFAULT false;
  END IF;
END $$;

-- ============================================================
-- 3. RPC: processar webhook de preapproval (assinatura)
--    Chamado pelo endpoint /api/mercadopago/webhook
-- ============================================================
CREATE OR REPLACE FUNCTION public.process_mp_preapproval_webhook(
  p_preapproval_id text,
  p_status text,
  p_payload jsonb
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.partner_subscriptions%ROWTYPE;
  v_plan public.partner_plans%ROWTYPE;
  v_partner_id uuid;
BEGIN
  -- Log do evento
  INSERT INTO public.mercadopago_webhook_logs (event_type, resource_id, resource_type, payload)
  VALUES ('preapproval_webhook', p_preapproval_id, 'preapproval', p_payload);

  -- Busca a assinatura pelo mp_preapproval_id
  SELECT s.* INTO v_sub
  FROM public.partner_subscriptions s
  WHERE s.mp_preapproval_id = p_preapproval_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Preapproval não encontrado: %', p_preapproval_id;
  END IF;

  v_partner_id := v_sub.partner_id;

  -- Atualiza status do MP na assinatura
  UPDATE public.partner_subscriptions
     SET mp_status = p_status,
         mp_last_payment_at = CASE WHEN p_status = 'authorized' THEN now() ELSE mp_last_payment_at END,
         updated_at = now()
   WHERE id = v_sub.id;

  -- Busca plano para regras de promoção
  SELECT * INTO v_plan
  FROM public.partner_plans
  WHERE id = v_sub.plan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plano não encontrado para assinatura %', v_sub.id;
  END IF;

  -- Lógica por status do MP
  IF p_status = 'authorized' THEN
    -- Primeira autorização: ativa assinatura, inicia contagem de promoção
    UPDATE public.partner_subscriptions
       SET status = 'active',
           started_at = COALESCE(started_at, now()),
           promo_applied = true,
           mp_payment_count = 1,
           updated_at = now()
     WHERE id = v_sub.id;

    -- Se tem promoção, define promo_ends_at (5 meses a partir de agora)
    IF v_plan.promo_price IS NOT NULL AND v_plan.promo_months IS NOT NULL THEN
      UPDATE public.partner_subscriptions
         SET promo_ends_at = now() + (v_plan.promo_months || ' months')::interval
       WHERE id = v_sub.id;
    END IF;

    -- Notifica parceiro
    INSERT INTO public.partner_notifications (partner_id, type, title, message, data)
    VALUES (v_partner_id, 'payment_received', 'Assinatura ativada',
      'Sua assinatura ' || v_plan.name || ' foi ativada com sucesso.',
      jsonb_build_object('subscription_id', v_sub.id, 'preapproval_id', p_preapproval_id));

  ELSIF p_status = 'cancelled' THEN
    -- Cancelamento: volta para Básico
    PERFORM public.admin_cancel_partner_subscription(v_partner_id);

  ELSIF p_status = 'paused' THEN
    -- Pausado: marca como grace_period
    UPDATE public.partner_subscriptions
       SET status = 'grace_period', updated_at = now()
     WHERE id = v_sub.id;

    INSERT INTO public.partner_notifications (partner_id, type, title, message)
    VALUES (v_partner_id, 'payment_overdue', 'Assinatura pausada',
      'Sua assinatura foi pausada. Regularize para evitar downgrade.');

  ELSIF p_status = 'pending' THEN
    -- Pendente: aguarda primeiro pagamento
    UPDATE public.partner_subscriptions
       SET status = 'pending', updated_at = now()
     WHERE id = v_sub.id;
  END IF;

  RETURN true;
END $$;

GRANT EXECUTE ON FUNCTION public.process_mp_preapproval_webhook(text, text, jsonb) TO authenticated;

-- ============================================================
-- 4. RPC: processar webhook de pagamento (cada parcela)
--    Conta pagamentos e gerencia transição promo → preço cheio
-- ============================================================
CREATE OR REPLACE FUNCTION public.process_mp_payment_webhook(
  p_payment_id text,
  p_preapproval_id text,
  p_status text,
  p_amount numeric,
  p_payload jsonb
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.partner_subscriptions%ROWTYPE;
  v_plan public.partner_plans%ROWTYPE;
  v_partner_id uuid;
  v_new_count integer;
BEGIN
  -- Log
  INSERT INTO public.mercadopago_webhook_logs (event_type, resource_id, resource_type, payload)
  VALUES ('payment_webhook', p_payment_id, 'payment', p_payload);

  IF p_status <> 'approved' THEN
    RETURN true; -- Só processa pagamentos aprovados
  END IF;

  -- Busca assinatura
  SELECT s.* INTO v_sub
  FROM public.partner_subscriptions s
  WHERE s.mp_preapproval_id = p_preapproval_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Preapproval não encontrado: %', p_preapproval_id;
  END IF;

  v_partner_id := v_sub.partner_id;

  -- Busca plano
  SELECT * INTO v_plan
  FROM public.partner_plans
  WHERE id = v_sub.plan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plano não encontrado';
  END IF;

  -- Incrementa contador de pagamentos
  UPDATE public.partner_subscriptions
     SET mp_payment_count = mp_payment_count + 1,
         mp_last_payment_at = now(),
         updated_at = now()
   WHERE id = v_sub.id
  RETURNING mp_payment_count INTO v_new_count;

  -- Se chegou no 5º pagamento E está em promoção, troca para preço cheio
  IF v_new_count = 5
     AND v_plan.promo_price IS NOT NULL
     AND v_sub.promo_ends_at IS NOT NULL
     AND v_sub.promo_ends_at > now() THEN

    -- Atualiza preapproval no MP para novo valor (preço cheio)
    -- Nota: a chamada real ao MP deve ser feita no backend (service_role)
    -- Aqui só marcamos que a promoção acabou
    UPDATE public.partner_subscriptions
       SET promo_ends_at = now(),
           promo_applied = false,
           updated_at = now()
     WHERE id = v_sub.id;

    INSERT INTO public.partner_notifications (partner_id, type, title, message, data)
    VALUES (v_partner_id, 'promo_ending', 'Promoção encerrada',
      'Sua promoção de ' || v_plan.promo_months || ' meses acabou. A partir do próximo mês o valor será de R$ ' || v_plan.price_monthly || '.',
      jsonb_build_object('subscription_id', v_sub.id, 'new_amount', v_plan.price_monthly));
  END IF;

  -- Notifica pagamento recebido
  INSERT INTO public.partner_notifications (partner_id, type, title, message, data)
  VALUES (v_partner_id, 'payment_received', 'Pagamento confirmado',
    'Recebemos seu pagamento de R$ ' || p_amount || '. Parcela #' || v_new_count || '.',
    jsonb_build_object('subscription_id', v_sub.id, 'payment_id', p_payment_id, 'amount', p_amount, 'payment_number', v_new_count));

  RETURN true;
END $$;

GRANT EXECUTE ON FUNCTION public.process_mp_payment_webhook(text, text, text, numeric, jsonb) TO authenticated;

-- ============================================================
-- 5. RPC: atualizar preapproval no MP para novo valor (preço cheio)
--    Chamado pelo backend quando a promoção acaba
-- ============================================================
CREATE OR REPLACE FUNCTION public.mp_update_preapproval_amount(
  p_preapproval_id text,
  p_new_amount numeric
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Esta função é um placeholder para documentar a intenção.
  -- A chamada HTTP real ao MP (PUT /preapproval/{id}) deve ser feita
  -- no backend Node (service_role) pois precisa do ACCESS_TOKEN.
  -- O frontend/admin não tem acesso ao token do MP.
  RETURN true;
END $$;

GRANT EXECUTE ON FUNCTION public.mp_update_preapproval_amount(text, numeric) TO authenticated;