-- ------------------------------------------------------------
-- partner_subscriptions: colunas, constraint e guard que faltavam
-- Correção de 30/11 — fluxos Mercado Pago quebrados em produção.
--
-- Sintomas confirmados (logs Vercel + probes de leitura na API):
--   POST /api/partner/plans/subscribe -> PGRST204
--     "Could not find the 'started_at' column of 'partner_subscriptions'"
--     (o mesmo INSERT existe em /plans/cancel).
--
-- Causas corrigidas aqui:
--   1. `started_at` e `expires_at` são REFERENCIADAS mas nunca criadas:
--      - app/api/partner/plans/subscribe e /cancel (INSERT)
--      - 20261122000007 (INSERT em admin_set_partner_plan e
--        admin_reactivate_partner_subscription)
--      - 20261122000008 (webhook preapproval: started_at = COALESCE(...))
--      -> erro de coluna em todos eles.
--   2. O CHECK de `status` não aceita 'grace_period', valor gravado pelo
--      webhook preapproval ao pausar (20261122000008) e exibido em
--      app/private/parceiros/[id]/page.tsx -> violação 23514.
--   3. admin_cancel_partner_subscription só aceitava is_admin() humano
--      (auth.uid()); o webhook a chama sob service_role (auth.uid() nulo)
--      -> RAISE 'Apenas administradores...'. Usa agora o mesmo padrão das
--      guardas irmãs (auth.role()).
--
-- Idempotente: ADD COLUMN IF NOT EXISTS, DROP/ADD CONSTRAINT e
-- CREATE OR REPLACE com a MESMA assinatura. Pode ser aplicada mais de
-- uma vez. Não altera grants de funções.
-- ------------------------------------------------------------

-- 1. Colunas ausentes -------------------------------------------------
ALTER TABLE public.partner_subscriptions
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

COMMENT ON COLUMN public.partner_subscriptions.started_at IS
  'Início da vigência da assinatura. Gravado no INSERT (subscribe/cancel/admin) e na autorização do webhook do Mercado Pago.';

COMMENT ON COLUMN public.partner_subscriptions.expires_at IS
  'Validade opcional da assinatura (ex.: cortesia com prazo). NULL = sem expiração.';

-- Backfill idempotente: linhas antigas ganham o início do período
-- corrente (ou a criação). WHERE started_at IS NULL => reexecução não
-- sobrescreve nada.
UPDATE public.partner_subscriptions
   SET started_at = COALESCE(current_period_start, created_at)
 WHERE started_at IS NULL;

-- 2. CHECK de status: inclui grace_period --------------------------------
-- (só expande o conjunto permitido: nenhuma linha existente deixa de
-- ser válida, por isso não é preciso NOT VALID.)
ALTER TABLE public.partner_subscriptions
  DROP CONSTRAINT IF EXISTS partner_subscriptions_status_check;

ALTER TABLE public.partner_subscriptions
  ADD CONSTRAINT partner_subscriptions_status_check
  CHECK (status IN ('pending', 'active', 'paused', 'grace_period', 'cancelled', 'expired'));

-- 3. admin_cancel_partner_subscription aceita service_role ---------------
-- O webhook de preapproval (process_mp_preapproval_webhook, SECURITY
-- DEFINER chamado com service_role) invoca esta função no ramo
-- 'cancelled'. is_admin() depende de auth.uid(), que é nulo nesse
-- contexto, e a função abortava. service_role/postgres passam direto;
-- clientes autenticados continuam exigindo admin de verdade.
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
GRANT EXECUTE ON FUNCTION public.admin_cancel_partner_subscription(uuid) TO service_role;
