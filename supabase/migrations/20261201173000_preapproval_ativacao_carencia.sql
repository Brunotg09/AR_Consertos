-- ============================================================
-- Ativação de assinatura, carência e downgrade (T5/T7/T10)
--
-- Depende de:
--   * 20261122000007_admin_partner_plan_rpcs.sql (RPCs base)
--   * 20261130043404_homologacao_segura.sql (is_admin/grants)
--   * 20261201021526_pagamentos_regras_negocio.sql (T2: índices,
--     colunas de carência e ux_partner_subscriptions_vigente)
--   * 20261201144125_payment_event_rpc.sql (T3: ledger)
--
-- APLICAÇÃO MANUAL (após T2 e T3). Idempotente: CREATE OR REPLACE com
-- a MESMA assinatura + ALTER autorizado.
--
-- Motivos:
--  * authorized precisa gravar partners.launch_offer_used_at (spec 4.1.5)
--    e iniciar promo_payments_count SEM zerar contagem de reativação;
--  * paused/rejected precisa abrir carência de 7 dias com a PRIMEIRA
--    data-limite preservada (spec 4.4), sem reverter downgrade deliberado;
--  * os downgrades locais precisam cancelar TODA assinatura vigente — o
--    índice parcial da T2 rejeita INSERT com outra vigente por parceiro.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. admin_cancel_partner_subscription: cancela toda vigente
--    (pending/active/grace_period) antes de criar o Básico.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_cancel_partner_subscription(
  p_partner_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_basico_id uuid;
BEGIN
  IF NOT public.is_admin()
     AND COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'Apenas administradores podem cancelar a assinatura do parceiro';
  END IF;

  -- Vigente = pending/active/grace_period (mesmo critério do índice parcial).
  -- Antes só 'active' era cancelado: sobrava uma vigente e o INSERT do
  -- Básico estourava ux_partner_subscriptions_vigente.
  UPDATE public.partner_subscriptions
     SET status = 'cancelled',
         cancelled_at = now(),
         updated_at = now()
   WHERE partner_id = p_partner_id
     AND status IN ('pending', 'active', 'grace_period');

  -- Cria/garante Básico ativo
  SELECT id INTO v_basico_id
  FROM public.partner_plans
  WHERE slug = 'basico' AND is_active = true;

  INSERT INTO public.partner_subscriptions (
    partner_id, plan_id, status,
    started_at, created_at, updated_at
  )
  VALUES (
    p_partner_id, v_basico_id, 'active',
    now(), now(), now()
  )
  ON CONFLICT DO NOTHING; -- Se já existir uma ativa Básico, não duplica

  -- Notificação
  INSERT INTO public.partner_notifications (partner_id, type, title, message)
  VALUES (p_partner_id, 'plan_downgraded', 'Assinatura cancelada',
    'Sua assinatura foi cancelada pela administração. Você voltou para o plano Básico.');

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_cancel_partner_subscription(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cancel_partner_subscription(uuid) TO service_role;

-- ------------------------------------------------------------
-- 2. admin_set_partner_plan: cancela toda vigente antes do INSERT
--    (Cortesia/Premium/Básico — T10 usa expires_at).
--    Esta função NÃO toca em partners.launch_offer_used_at:
--    cortesia/concessão manual não consome a oferta de lançamento.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_set_partner_plan(
  p_partner_id uuid,
  p_plan_slug text,
  p_expires_at timestamptz DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan_id uuid;
  v_sub_id uuid;
  v_promo_ends timestamptz;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem alterar o plano do parceiro';
  END IF;

  SELECT id INTO v_plan_id
  FROM public.partner_plans
  WHERE slug = p_plan_slug AND is_active = true;

  IF v_plan_id IS NULL THEN
    RAISE EXCEPTION 'Plano não encontrado ou inativo: %', p_plan_slug;
  END IF;

  -- Cancela TODA assinatura vigente (pending/active/grace_period) para a
  -- nova não estourar ux_partner_subscriptions_vigente.
  UPDATE public.partner_subscriptions
     SET status = 'cancelled',
         cancelled_at = now(),
         updated_at = now()
   WHERE partner_id = p_partner_id
     AND status IN ('pending', 'active', 'grace_period');

  -- Calcula promo_ends_at para Premium (5 meses a R$ 34,99)
  IF p_plan_slug = 'premium' THEN
    v_promo_ends := now() + interval '5 months';
  ELSE
    v_promo_ends := NULL;
  END IF;

  INSERT INTO public.partner_subscriptions (
    partner_id, plan_id, status,
    promo_ends_at, expires_at,
    started_at, created_at, updated_at
  )
  VALUES (
    p_partner_id, v_plan_id, 'active',
    v_promo_ends, p_expires_at,
    now(), now(), now()
  )
  RETURNING id INTO v_sub_id;

  -- Notificação ao parceiro
  INSERT INTO public.partner_notifications (partner_id, type, title, message, data)
  VALUES (
    p_partner_id,
    CASE WHEN p_plan_slug = 'basico' THEN 'plan_downgraded'
         ELSE 'plan_upgraded' END,
    'Plano alterado',
    'Seu plano foi alterado para ' ||
      (SELECT name FROM public.partner_plans WHERE id = v_plan_id) || '.',
    jsonb_build_object('plan_slug', p_plan_slug, 'subscription_id', v_sub_id)
  );

  RETURN v_sub_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_set_partner_plan(uuid, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_partner_plan(uuid, text, timestamptz) TO service_role;

-- ------------------------------------------------------------
-- 3. process_mp_preapproval_webhook: ativação (T5) e carência (T7)
-- ------------------------------------------------------------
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
  v_offer_eligible boolean := false;
  v_status text := lower(COALESCE(p_status, ''));
  v_first_grace boolean;
  v_was_pending boolean;
BEGIN
  -- Log do evento (auditoria)
  INSERT INTO public.mercadopago_webhook_logs (event_type, resource_id, resource_type, payload)
  VALUES ('preapproval_webhook', p_preapproval_id, 'preapproval', COALESCE(p_payload, '{}'::jsonb));

  SELECT s.* INTO v_sub
  FROM public.partner_subscriptions s
  WHERE s.mp_preapproval_id = p_preapproval_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Preapproval não encontrado: %', p_preapproval_id;
  END IF;

  v_partner_id := v_sub.partner_id;
  v_was_pending := v_sub.status = 'pending';
  v_first_grace := v_sub.grace_ends_at IS NULL AND v_sub.status <> 'grace_period';

  SELECT * INTO v_plan FROM public.partner_plans WHERE id = v_sub.plan_id;

  -- Espelha o status do MP (auditoria) sem mexer no status local
  UPDATE public.partner_subscriptions
     SET mp_status = v_status,
         mp_last_payment_at = CASE WHEN v_status = 'authorized'
                                   THEN now() ELSE mp_last_payment_at END,
         updated_at = now()
   WHERE id = v_sub.id;

  IF v_status = 'authorized' THEN
    -- Oferta de lançamento vale para o PRIMEIRO uso (spec 4.1.5)
    SELECT (p.launch_offer_used_at IS NULL)
      INTO v_offer_eligible
      FROM public.partners p
     WHERE p.id = v_partner_id;

    -- Primeira autorização ativa; reativação em carência mantém a
    -- contagem existente (promo_payments_count só começa em zero aqui).
    -- trial_ends_at e mp_transaction_amount vêm do subscribe (T5).
    UPDATE public.partner_subscriptions
       SET status = CASE WHEN status IN ('pending', 'grace_period')
                         THEN 'active' ELSE status END,
           started_at = COALESCE(started_at, now()),
           grace_ends_at = NULL,
           current_period_start = now(),
           current_period_end = now() + interval '1 month',
           promo_payments_count = CASE WHEN v_was_pending
                                       THEN 0 ELSE promo_payments_count END,
           updated_at = now()
     WHERE id = v_sub.id;

    IF COALESCE(v_offer_eligible, false) THEN
      UPDATE public.partners
         SET launch_offer_used_at = now()
       WHERE id = v_partner_id
         AND launch_offer_used_at IS NULL;
    END IF;

    IF v_was_pending THEN
      IF v_plan.id IS NOT NULL THEN
        INSERT INTO public.partner_notifications (partner_id, type, title, message, data)
        VALUES (v_partner_id, 'payment_received', 'Assinatura ativada',
          'Sua assinatura ' || v_plan.name || ' foi ativada com sucesso.',
          jsonb_build_object('subscription_id', v_sub.id, 'preapproval_id', p_preapproval_id));
      END IF;
    END IF;

  ELSIF v_status IN ('paused', 'rejected') THEN
    -- T7 (spec 4.4): carência de 7 dias, primeira data-limite preservada.
    -- Só entra em carência quem ainda está vigente: um aviso atrasado de
    -- 'paused' NÃO pode reverter um downgrade deliberado para 'paused'.
    IF v_sub.status IN ('pending', 'active', 'grace_period') THEN
      UPDATE public.partner_subscriptions
         SET status = 'grace_period',
             grace_ends_at = COALESCE(v_sub.grace_ends_at, now() + interval '7 days'),
             updated_at = now()
       WHERE id = v_sub.id;

      IF v_first_grace THEN
        INSERT INTO public.partner_notifications (partner_id, type, title, message, data)
        VALUES (v_partner_id, 'payment_overdue', 'Assinatura em carência',
          'Houve uma pendência de pagamento. Você tem 7 dias para regularizar antes do downgrade.',
          jsonb_build_object('subscription_id', v_sub.id,
                             'grace_ends_at', COALESCE(v_sub.grace_ends_at, now() + interval '7 days')));
      END IF;
    END IF;

  ELSIF v_status = 'cancelled' THEN
    -- Cancelamento remoto: downgrade local (Básico) — remote já aconteceu.
    IF v_sub.status IN ('pending', 'active', 'grace_period') THEN
      PERFORM public.admin_cancel_partner_subscription(v_partner_id);
    END IF;

  ELSIF v_status = 'pending' THEN
    -- Reaviso de "aguardando autorização": nunca rebaixa quem já está
    -- active/grace (benefício mudaria para Básico sem causa).
    UPDATE public.partner_subscriptions
       SET status = 'pending', updated_at = now()
     WHERE id = v_sub.id AND status = 'pending';
  END IF;

  RETURN true;
END;
$$;

-- Somente o servidor processa o webhook do MP (mesma política do ledger).
REVOKE ALL ON FUNCTION public.process_mp_preapproval_webhook(text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_mp_preapproval_webhook(text, text, jsonb)
  TO service_role;

COMMENT ON FUNCTION public.process_mp_preapproval_webhook(text, text, jsonb) IS
  'Webhook do preapproval do MP: authorized ativa e grava launch_offer_used_at; paused/rejected abre carência de 7 dias (primeira data-limite preservada, sem reverter downgrade deliberado); cancelled faz downgrade. Somente service_role.';

COMMIT;
