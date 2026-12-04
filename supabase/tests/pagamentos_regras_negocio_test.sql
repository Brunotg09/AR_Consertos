-- ============================================================
-- Testes pgTAP — Pagamentos: regras de negócio (T2 + T3)
-- Rodar DEPOIS de aplicar, em Supabase LOCAL isolado:
--   20261201021526_pagamentos_regras_negocio.sql
--   20261201144125_payment_event_rpc.sql
--
-- Execução: supabase test db
-- Roda em transação e dá ROLLBACK: não altera dados.
-- ============================================================
BEGIN;

SELECT plan(26);

-- ------------------------------------------------------------
-- Fixtures (tudo descartado no ROLLBACK)
-- ------------------------------------------------------------
INSERT INTO public.partner_plans (
  id, slug, name, price_monthly, promo_months, max_active_fichas,
  max_afiliados_per_ficha, allows_photos, allows_advanced_reports,
  allows_goals_economy, ai_daily_limit, is_active, sort_order,
  created_at, updated_at
) VALUES (
  '11111111-1111-1111-1111-111111111111', 'pgtap-plan', 'Plano pgTAP', 0, 0, 1, 1,
  false, false, false, 10, true, 99, now(), now()
);

INSERT INTO public.partners (id, full_name, email, phone, cpf, categories, total_ratings)
VALUES (
  '22222222-2222-2222-2222-222222222222',
  'Parceiro pgTAP', 'pgtap@example.com', '79999999999', '00000000000', '{}', 0
);

INSERT INTO public.partner_subscriptions (id, partner_id, plan_id, status, created_at, updated_at)
VALUES (
  '33333333-3333-3333-3333-333333333333',
  '22222222-2222-2222-2222-222222222222',
  '11111111-1111-1111-1111-111111111111',
  'active', now(), now()
);

INSERT INTO public.order_items (id, item_type, item_id, item_name, price, quantity, amount_paid, payment_status)
VALUES
  (900001, 'servico', 1, 'Item pgTAP A', 100, 1, 0, 'pendente'),
  (900002, 'servico', 1, 'Item pgTAP B', 100, 1, 0, 'pendente');

-- ------------------------------------------------------------
-- Ledger existe
-- ------------------------------------------------------------
SELECT has_table('public', 'payment_events', 'ledger payment_events existe');

-- ------------------------------------------------------------
-- Aprovação e saldo derivado
-- ------------------------------------------------------------
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-1', 'approved', 'order_item', '900001', 40, 'pgtap:item:1', NULL, '{}');

SELECT is(
  (SELECT count(*) FROM public.payment_events WHERE external_event_key = 'pgtap:item:1'),
  1::bigint,
  'evento aprovado gravado no ledger'
);

SELECT is(
  (SELECT amount_paid FROM public.order_items WHERE id = 900001),
  40::numeric,
  'saldo do item derivado do evento = 40'
);

-- ------------------------------------------------------------
-- Idempotência por chave externa
-- ------------------------------------------------------------
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-1', 'approved', 'order_item', '900001', 40, 'pgtap:item:1', NULL, '{}');

SELECT is(
  (SELECT count(*) FROM public.payment_events WHERE target_type = 'order_item' AND target_id = '900001'),
  1::bigint,
  'reenvio da mesma chave não cria segundo evento'
);

SELECT is(
  (SELECT amount_paid FROM public.order_items WHERE id = 900001),
  40::numeric,
  'reenvio não reaplica efeito no saldo'
);

-- ------------------------------------------------------------
-- Dois reembolsos parciais distintos
-- ------------------------------------------------------------
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-2', 'approved', 'order_item', '900001', 60, 'pgtap:item:2', NULL, '{}');
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-2', 'refunded', 'order_item', '900001', 30, 'pgtap:item:r1', 'pgtap:refund:1', '{}');
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-2', 'refunded', 'order_item', '900001', 20, 'pgtap:item:r2', 'pgtap:refund:2', '{}');

SELECT is(
  (SELECT count(*) FROM public.payment_events WHERE event_type = 'refunded' AND target_id = '900001'),
  2::bigint,
  'dois reembolsos parciais distintos viram dois eventos'
);

SELECT is(
  (SELECT amount_paid FROM public.order_items WHERE id = 900001),
  50::numeric,
  'saldo 100 - 30 - 20 = 50'
);

SELECT is(
  (SELECT payment_status FROM public.order_items WHERE id = 900001),
  'pago_parcial',
  'estado parcial após reembolso parcial'
);

-- Reembolso repetido (mesmo refund_id) não duplica
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-2', 'refunded', 'order_item', '900001', 30, 'pgtap:item:r1', 'pgtap:refund:1', '{}');

SELECT is(
  (SELECT count(*) FROM public.payment_events WHERE event_type = 'refunded' AND target_id = '900001'),
  2::bigint,
  'mesmo refund_id não duplica evento nem saldo'
);

-- ------------------------------------------------------------
-- Reversão maior que o aprovado: saldo nunca negativo
-- ------------------------------------------------------------
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-3', 'approved', 'order_item', '900002', 30, 'pgtap:itemB:1', NULL, '{}');
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-3', 'refunded', 'order_item', '900002', 80, 'pgtap:itemB:r1', 'pgtap:refund:B1', '{}');

SELECT is(
  (SELECT amount_paid FROM public.order_items WHERE id = 900002),
  0::numeric,
  'reversão maior que o aprovado zera o saldo (nunca negativo)'
);

SELECT is(
  (SELECT payment_status FROM public.order_items WHERE id = 900002),
  'cancelado',
  'saldo zerado por reversão marca cancelado'
);

-- ------------------------------------------------------------
-- Uma assinatura vigente por parceiro
-- ------------------------------------------------------------
SELECT throws_ok($$
  INSERT INTO public.partner_subscriptions (partner_id, plan_id, status, created_at, updated_at)
  VALUES (
    '22222222-2222-2222-2222-222222222222',
    '11111111-1111-1111-1111-111111111111',
    'pending', now(), now()
  )
$$, '23505', NULL, 'índice único impede duas assinaturas vigentes para o mesmo parceiro');

-- ------------------------------------------------------------
-- Promoção: approved conta, authorized/rejected não
-- ------------------------------------------------------------
SELECT public.record_payment_event('mercadopago', 'pgtap-sub-1', 'approved', 'partner_subscription', '33333333-3333-3333-3333-333333333333', 34.99, 'pgtap:sub:1', NULL, '{}');

SELECT is(
  (SELECT promo_payments_count FROM public.partner_subscriptions WHERE id = '33333333-3333-3333-3333-333333333333'),
  1,
  'approved incrementa a contagem promocional'
);

SELECT throws_ok($$
  SELECT public.record_payment_event('mercadopago', 'pgtap-sub-1', 'authorized', 'partner_subscription', '33333333-3333-3333-3333-333333333333', 34.99, 'pgtap:sub:auth', NULL, '{}')
$$, 'P0001', NULL, 'authorized não é evento de ledger (não incrementa promoção)');

SELECT public.record_payment_event('mercadopago', 'pgtap-sub-1', 'rejected', 'partner_subscription', '33333333-3333-3333-3333-333333333333', 0, 'pgtap:sub:rej', NULL, '{}');

SELECT is(
  (SELECT promo_payments_count FROM public.partner_subscriptions WHERE id = '33333333-3333-3333-3333-333333333333'),
  1,
  'rejected não incrementa a contagem promocional'
);

SELECT ok(
  (SELECT grace_ends_at IS NOT NULL FROM public.partner_subscriptions WHERE id = '33333333-3333-3333-3333-333333333333'),
  'rejected abre carência'
);

-- Carência nunca prorroga
CREATE TEMP TABLE _grace_check AS
SELECT grace_ends_at AS first_deadline
FROM public.partner_subscriptions
WHERE id = '33333333-3333-3333-3333-333333333333';

SELECT public.record_payment_event('mercadopago', 'pgtap-sub-1', 'rejected', 'partner_subscription', '33333333-3333-3333-3333-333333333333', 0, 'pgtap:sub:rej2', NULL, '{}');

SELECT ok(
  (SELECT s.grace_ends_at = g.first_deadline
     FROM public.partner_subscriptions s, _grace_check g
    WHERE s.id = '33333333-3333-3333-3333-333333333333'),
  'novo rejected preserva a primeira data-limite da carência'
);

-- Aprovação dentro da carência: limpa prazo e reativa
SELECT public.record_payment_event('mercadopago', 'pgtap-sub-1', 'approved', 'partner_subscription', '33333333-3333-3333-3333-333333333333', 34.99, 'pgtap:sub:2', NULL, '{}');

SELECT ok(
  (SELECT grace_ends_at IS NULL AND status = 'active'
     FROM public.partner_subscriptions WHERE id = '33333333-3333-3333-3333-333333333333'),
  'aprovação dentro da carência limpa o prazo e reativa a assinatura'
);

SELECT is(
  (SELECT promo_payments_count FROM public.partner_subscriptions WHERE id = '33333333-3333-3333-3333-333333333333'),
  2,
  'contagem promocional segue após reativação'
);

-- ------------------------------------------------------------
-- Transição de preço na 4ª aprovação
-- ------------------------------------------------------------
SELECT public.record_payment_event('mercadopago', 'pgtap-sub-1', 'approved', 'partner_subscription', '33333333-3333-3333-3333-333333333333', 34.99, 'pgtap:sub:3', NULL, '{}');
SELECT public.record_payment_event('mercadopago', 'pgtap-sub-1', 'approved', 'partner_subscription', '33333333-3333-3333-3333-333333333333', 34.99, 'pgtap:sub:4', NULL, '{}');

SELECT is(
  (SELECT promo_payments_count FROM public.partner_subscriptions WHERE id = '33333333-3333-3333-3333-333333333333'),
  4,
  'quatro aprovações distintas somam quatro'
);

SELECT ok(
  (SELECT price_transition_pending FROM public.partner_subscriptions WHERE id = '33333333-3333-3333-3333-333333333333'),
  '4ª aprovação sinaliza transição de preço pendente'
);

-- ------------------------------------------------------------
-- Privilégios do ledger
-- ------------------------------------------------------------
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.payment_events', 'UPDATE'),
  'authenticated não altera o ledger'
);

SELECT ok(
  NOT has_table_privilege('authenticated', 'public.payment_events', 'DELETE'),
  'authenticated não apaga o ledger'
);

SELECT ok(
  NOT has_table_privilege('authenticated', 'public.payment_events', 'INSERT'),
  'authenticated não insere no ledger'
);

SELECT ok(
  has_table_privilege('service_role', 'public.payment_events', 'INSERT'),
  'service_role insere no ledger'
);

-- ------------------------------------------------------------
-- Concorrência (simulada em sequência): mesma chave, um evento.
-- A proteção real é o ON CONFLICT (external_event_key) do INSERT.
-- ------------------------------------------------------------
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-9', 'approved', 'order', '00000000-0000-0000-0000-000000000009', 10, 'pgtap:race', NULL, '{}');
SELECT public.record_payment_event('mercadopago', 'pgtap-mp-9', 'approved', 'order', '00000000-0000-0000-0000-000000000009', 10, 'pgtap:race', NULL, '{}');

SELECT is(
  (SELECT count(*) FROM public.payment_events WHERE external_event_key = 'pgtap:race'),
  1::bigint,
  'duas chamadas com a mesma chave geram um único evento'
);

SELECT * FROM finish();
ROLLBACK;
