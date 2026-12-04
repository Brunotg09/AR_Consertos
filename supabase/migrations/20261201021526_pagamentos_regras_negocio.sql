-- ============================================================
-- Pagamentos — regras de negócio: ledger + assinaturas (T2)
--
-- Spec:  docs/superpowers/specs/2026-11-30-pagamentos-regras-negocio-design.md
-- Plano: docs/superpowers/plans/2026-11-30-pagamentos-regras-negocio.md
--
-- APLICAÇÃO MANUAL (homologação primeiro). Idempotente: IF NOT EXISTS,
-- DROP … IF EXISTS e ON CONFLICT em todo o arquivo; pode ser reaplicada.
-- Aborte SEM reparo automático se houver dados que impeçam o índice
-- único de assinatura vigente (os IDs são listados).
--
-- O RPC record_payment_event (T3) é entregue em migration própria.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 0. Pré-condição: uma assinatura vigente por parceiro
--    (necessária para o índice parcial único da seção 5)
-- ------------------------------------------------------------
DO $$
DECLARE
  v_dups text;
BEGIN
  SELECT string_agg(partner_id::text, ', ') INTO v_dups
  FROM (
    SELECT partner_id
    FROM public.partner_subscriptions
    WHERE status IN ('pending', 'active', 'grace_period')
    GROUP BY partner_id
    HAVING count(*) > 1
  ) d;

  IF v_dups IS NOT NULL THEN
    RAISE EXCEPTION 'MIGRATION ABORTADA: mais de uma assinatura vigente por parceiro. partner_id(s): %. Concilie os registros e reaplique. Nenhuma alteração foi feita.', v_dups;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 1. payment_events — ledger append-only
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payment_events (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider              text NOT NULL DEFAULT 'mercadopago',
  mp_payment_id         text NOT NULL,
  event_type            text NOT NULL
                        CHECK (event_type IN ('approved', 'rejected', 'refunded', 'chargeback')),
  target_type           text NOT NULL
                        CHECK (target_type IN ('order_item', 'order', 'service_order', 'partner_subscription')),
  -- text porque order_items.id é integer e os demais alvos são uuid
  target_id             text NOT NULL,
  amount                numeric(12,2) NOT NULL CHECK (amount >= 0),
  -- chave de idempotência: reenvio do MP nunca duplica efeito
  external_event_key    text NOT NULL,
  refund_id             text,
  actor_user_id         uuid, -- preenchido em ação administrativa (reembolso manual)
  reason                text,
  payload               jsonb NOT NULL, -- sanitizado: sem cartão, token ou PII
  occurred_at           timestamptz NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  -- parcela do split a recuperar em reembolso/chargeback (conciliação manual)
  split_recovery_amount numeric(12,2) NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_events_external_key
  ON public.payment_events (external_event_key);

CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_events_refund_id
  ON public.payment_events (refund_id)
  WHERE refund_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_events_target
  ON public.payment_events (target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_payment_events_mp_payment
  ON public.payment_events (mp_payment_id);

COMMENT ON TABLE public.payment_events IS
  'Ledger append-only de eventos de pagamento. O saldo do alvo é derivado (approved - refunded - chargeback), nunca confiado ao payload do Mercado Pago.';

-- ------------------------------------------------------------
-- 2. Append-only: ninguém altera/apaga o ledger, exceto service_role
--    (conciliação manual). Mesmo padrão das guardas do projeto.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.payment_events_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres') THEN
    RAISE EXCEPTION 'payment_events é append-only';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payment_events_append_only ON public.payment_events;
CREATE TRIGGER trg_payment_events_append_only
  BEFORE UPDATE OR DELETE ON public.payment_events
  FOR EACH ROW EXECUTE FUNCTION public.payment_events_append_only();

-- ------------------------------------------------------------
-- 3. Colunas novas em partner_subscriptions
--    started_at/expires_at já foram criadas pela correção
--    20261130230645 (mantidas aqui por segurança).
-- ------------------------------------------------------------
ALTER TABLE public.partner_subscriptions
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS grace_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS promo_payments_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS price_transition_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS mp_transaction_amount numeric(12,2),
  ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz;

COMMENT ON COLUMN public.partner_subscriptions.grace_ends_at IS
  'Fim da carência por inadimplência. A primeira data-limite é preservada: nunca prorroga.';
COMMENT ON COLUMN public.partner_subscriptions.promo_payments_count IS
  'Cobranças promocionais aprovadas (só conta approved distinto). Em OFFER.promoPayments a 5ª vai a preço cheio.';
COMMENT ON COLUMN public.partner_subscriptions.price_transition_pending IS
  'true quando a transição de preço já é devida e o PUT no MP ainda não foi confirmado.';
COMMENT ON COLUMN public.partner_subscriptions.mp_transaction_amount IS
  'Valor atualmente configurado no preapproval do MP (34.99 promo / 49.99 cheio).';
COMMENT ON COLUMN public.partner_subscriptions.trial_ends_at IS
  'Fim do trial de 30 dias concedido na primeira assinatura do parceiro.';

-- ------------------------------------------------------------
-- 4. CHECK de status: aceita grace_period
--    (já corrigido em 20261130230645; repetido por idempotência)
-- ------------------------------------------------------------
ALTER TABLE public.partner_subscriptions
  DROP CONSTRAINT IF EXISTS partner_subscriptions_status_check;

ALTER TABLE public.partner_subscriptions
  ADD CONSTRAINT partner_subscriptions_status_check
  CHECK (status IN ('pending', 'active', 'grace_period', 'paused', 'cancelled', 'expired'));

-- ------------------------------------------------------------
-- 5. Uma assinatura vigente por parceiro
-- ------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS ux_partner_subscriptions_vigente
  ON public.partner_subscriptions (partner_id)
  WHERE status IN ('pending', 'active', 'grace_period');

-- ------------------------------------------------------------
-- 6. payment_intents.status: estados de reversão
-- ------------------------------------------------------------
ALTER TABLE public.payment_intents
  DROP CONSTRAINT IF EXISTS payment_intents_status_check;

ALTER TABLE public.payment_intents
  ADD CONSTRAINT payment_intents_status_check
  CHECK (status IN (
    'created', 'processing', 'approved', 'rejected', 'failed',
    'partially_refunded', 'refunded', 'chargeback'
  ));

-- ------------------------------------------------------------
-- 7. partners.launch_offer_used_at (oferta de lançamento é única)
-- ------------------------------------------------------------
ALTER TABLE public.partners
  ADD COLUMN IF NOT EXISTS launch_offer_used_at timestamptz;

COMMENT ON COLUMN public.partners.launch_offer_used_at IS
  'Marcado na autorização do 1º preapproval: impede conceder trial/promoção de lançamento duas vezes ao mesmo parceiro.';

-- ------------------------------------------------------------
-- 8. Backfill idempotente
-- ------------------------------------------------------------

-- 8a. Marca a oferta de lançamento como já usada por quem tem
--     preapproval (a primeira data é preservada nas reaplicações).
UPDATE public.partners p
   SET launch_offer_used_at = COALESCE(
         p.launch_offer_used_at,
         (SELECT min(s.created_at)
            FROM public.partner_subscriptions s
           WHERE s.partner_id = p.id
             AND s.mp_preapproval_id IS NOT NULL)
       )
 WHERE EXISTS (
   SELECT 1
     FROM public.partner_subscriptions s
    WHERE s.partner_id = p.id
      AND s.mp_preapproval_id IS NOT NULL
 );

-- 8b. Valor atual do preapproval quando inferível (só preenche vazio).
UPDATE public.partner_subscriptions s
   SET mp_transaction_amount = CASE
         WHEN s.promo_applied
           OR (s.promo_ends_at IS NOT NULL AND s.promo_ends_at > now())
           THEN 34.99
         ELSE 49.99
       END
 WHERE s.mp_transaction_amount IS NULL
   AND s.mp_preapproval_id IS NOT NULL;

-- 8c. Aprovações históricas viram eventos do ledger, com chave
--     determinística backfill:<payment_history.id> (reenvio não duplica).
INSERT INTO public.payment_events (
  provider, mp_payment_id, event_type, target_type, target_id,
  amount, external_event_key, payload, occurred_at
)
SELECT
  'mercadopago',
  COALESCE(h.mp_payment_id, 'backfill:' || h.id::text),
  'approved',
  'service_order',
  h.service_order_id::text,
  h.amount,
  'backfill:' || h.id::text,
  jsonb_build_object('source', 'backfill', 'payment_method', h.payment_method),
  COALESCE(h.paid_at, h.created_at)
FROM public.payment_history h
WHERE h.status = 'approved'
ON CONFLICT (external_event_key) DO NOTHING;

-- 8d. Relatório de divergências: saldo local sem evento correspondente.
--     Só reporta (RAISE NOTICE); NÃO há reparo automático.
DO $$
DECLARE
  v_total integer;
  v_amostra text;
BEGIN
  SELECT count(*) INTO v_total
  FROM public.payment_intents i
  WHERE i.status = 'approved'
    AND i.mp_payment_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.payment_events e
       WHERE e.mp_payment_id = i.mp_payment_id
    );

  IF v_total > 0 THEN
    SELECT string_agg(id::text, ', ') INTO v_amostra
    FROM (
      SELECT i.id
      FROM public.payment_intents i
      WHERE i.status = 'approved'
        AND i.mp_payment_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.payment_events e
           WHERE e.mp_payment_id = i.mp_payment_id
        )
      ORDER BY i.created_at DESC
      LIMIT 10
    ) s;

    RAISE NOTICE 'Divergência (conciliação manual): % intenção(ões) aprovada(s) sem evento no ledger. Amostra de IDs: %', v_total, v_amostra;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 9. Grants do ledger: cliente não escreve nem apaga.
--    Inserção somente via service_role (o webhook chama o RPC com a
--    chave de serviço). Sem policies para authenticated: RLS fecha o resto.
-- ------------------------------------------------------------
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.payment_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_events TO service_role;

COMMIT;
