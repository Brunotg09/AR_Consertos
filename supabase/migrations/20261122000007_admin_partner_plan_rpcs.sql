/*
 * RPCs de admin para gestão de plano do parceiro.
 * - admin_set_partner_plan: atribui Cortesia/VIP/Básico/Premium
 * - admin_cancel_partner_subscription: cancela assinatura ativa
 * - admin_reactivate_partner_subscription: reativa (volta ao plano anterior)
 *
 * Todos exigem public.is_admin() = true.
 * Fonte única do plano: public.partner_subscriptions.
 */

-- ============================================================
-- 1. Atribuir plano ao parceiro (admin)
--    Cria/atualiza assinatura ativa e limpa antigas.
--    p_plan_slug: 'basico' | 'premium' | 'cortesia'
--    p_expires_at: opcional (para Cortesia com validade)
-- ============================================================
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

  -- Cancela assinaturas ativas antigas
  UPDATE public.partner_subscriptions
     SET status = 'cancelled',
         cancelled_at = now(),
         updated_at = now()
   WHERE partner_id = p_partner_id
     AND status = 'active';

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
         WHEN p_plan_slug = 'premium' THEN 'plan_upgraded'
         ELSE 'plan_upgraded' END,
    'Plano alterado',
    'Seu plano foi alterado para ' ||
      (SELECT name FROM public.partner_plans WHERE id = v_plan_id) || '.',
    jsonb_build_object('plan_slug', p_plan_slug, 'subscription_id', v_sub_id)
  );

  RETURN v_sub_id;
END $$;

GRANT EXECUTE ON FUNCTION public.admin_set_partner_plan(uuid, text, timestamptz) TO authenticated;

-- ============================================================
-- 2. Cancelar assinatura ativa do parceiro (admin)
--    Volta para Básico automaticamente.
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_cancel_partner_subscription(
  p_partner_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_basico_id uuid;
  v_sub_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem cancelar a assinatura do parceiro';
  END IF;

  -- Cancela a ativa
  UPDATE public.partner_subscriptions
     SET status = 'cancelled',
         cancelled_at = now(),
         updated_at = now()
   WHERE partner_id = p_partner_id
     AND status = 'active';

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
END $$;

GRANT EXECUTE ON FUNCTION public.admin_cancel_partner_subscription(uuid) TO authenticated;

-- ============================================================
-- 3. Reativar assinatura (volta ao plano anterior se houver,
--    ou mantém a atual se só estava expirada)
-- ============================================================
CREATE OR REPLACE FUNCTION public.admin_reactivate_partner_subscription(
  p_partner_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.partner_subscriptions%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem reativar a assinatura do parceiro';
  END IF;

  -- Tenta achar a última cancelada/expirada com plano Premium/Cortesia
  SELECT * INTO v_sub
  FROM public.partner_subscriptions
  WHERE partner_id = p_partner_id
    AND status IN ('cancelled', 'expired')
    AND plan_id IN (SELECT id FROM public.partner_plans WHERE slug IN ('premium', 'cortesia'))
  ORDER BY updated_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    -- Se não tem histórico Premium/Cortesia, não faz nada (já deve ter Básico)
    RETURN false;
  END IF;

  -- Cancela a ativa atual (se houver)
  UPDATE public.partner_subscriptions
     SET status = 'cancelled', cancelled_at = now(), updated_at = now()
   WHERE partner_id = p_partner_id AND status = 'active';

  -- Reativa a anterior
  INSERT INTO public.partner_subscriptions (
    partner_id, plan_id, status,
    promo_ends_at, expires_at,
    started_at, created_at, updated_at
  )
  VALUES (
    v_sub.partner_id, v_sub.plan_id, 'active',
    CASE WHEN (SELECT slug FROM public.partner_plans WHERE id = v_sub.plan_id) = 'premium'
         THEN now() + interval '5 months' ELSE NULL END,
    v_sub.expires_at,
    now(), now(), now()
  );

  -- Notificação
  INSERT INTO public.partner_notifications (partner_id, type, title, message)
  SELECT p_partner_id, 'plan_upgraded', 'Assinatura reativada',
    'Sua assinatura ' || (SELECT name FROM public.partner_plans WHERE id = v_sub.plan_id) || ' foi reativada pela administração.'
  WHERE true;

  RETURN true;
END $$;

GRANT EXECUTE ON FUNCTION public.admin_reactivate_partner_subscription(uuid) TO authenticated;