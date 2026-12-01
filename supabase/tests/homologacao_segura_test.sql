-- ============================================================
-- Testes pgTAP — Tarefa 2: proteção de dados
-- Rodo depois de aplicar20261130043404_homologacao_segura.sql
--
-- Execução (apenas em Supabase LOCAL isolado):
--   supabase test db
--
-- Roda em transação e dá ROLLBACK: não altera dados.
-- ============================================================
BEGIN;

SELECT plan(47);

-- ------------------------------------------------------------
-- 1. Leitura pública de parceiros removida
-- ------------------------------------------------------------
SELECT hasnt_policy(
  'public', 'partners', 'public_read_active_partners',
  'policy de leitura pública de parceiros ativos foi removida'
);

SELECT hasnt_policy(
  'public', 'partners', 'public_select_active_partners',
  'policy legada de leitura pública também foi removida'
);

-- ------------------------------------------------------------
-- 2. Projeção pública segura existe
-- ------------------------------------------------------------
SELECT has_view(
  'public', 'active_partners_directory',
  'view de parceiros ativos com colunas seguras existe'
);

SELECT is(
  (
    SELECT string_agg(column_name, ',' ORDER BY column_name)
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'active_partners_directory'
  ),
  'categories,full_name,id,mp_connected',
  'view projeta exatamente 4 colunas seguras'
);

-- ------------------------------------------------------------
-- 3. Privilegios de tabela
-- ------------------------------------------------------------
SELECT ok(
  NOT has_table_privilege('anon', 'public.partners', 'SELECT'),
  'anon nao le a tabela partners'
);

SELECT ok(
  NOT has_table_privilege('anon', 'public.partners', 'INSERT'),
  'anon nao insere em partners'
);

SELECT ok(
  has_table_privilege('authenticated', 'public.active_partners_directory', 'SELECT'),
  'autenticado le a projecao segura'
);

SELECT ok(
  NOT has_table_privilege('anon', 'public.active_partners_directory', 'SELECT'),
  'anon nao le a projecao (nenhuma pagina publica precisa)'
);

-- ------------------------------------------------------------
-- 4. get_service_order_by_rating_token: RETORNO MUDOU
--    SETOF service_orders -> RETURNS TABLE (record + proretset).
--    Se voltar a SETOF service_orders, volta o SELECT * com PII.
-- ------------------------------------------------------------
SELECT ok(
  (
    SELECT p.prorettype = 'record'::regtype AND p.proretset
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'get_service_order_by_rating_token'
      AND pg_get_function_identity_arguments(p.oid) = 'uuid'
  ),
  'avaliacao retorna TABLE de colunas explicitas, nao SETOF service_orders'
);

-- ------------------------------------------------------------
-- 5. Grants das RPCs
-- ------------------------------------------------------------
SELECT ok(
  NOT has_function_privilege('anon', 'public.get_service_net_total(uuid)', 'EXECUTE'),
  'anon nao executa get_service_net_total'
);

SELECT ok(
  has_function_privilege('authenticated', 'public.get_service_net_total(uuid)', 'EXECUTE'),
  'autenticado executa get_service_net_total (com guarda interna)'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.get_partner_performance(uuid)', 'EXECUTE'),
  'anon nao executa get_partner_performance'
);

SELECT ok(
  has_function_privilege('anon', 'public.get_service_order_by_rating_token(uuid)', 'EXECUTE'),
  'avaliacao continua publica (exige o token)'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.submit_service_rating(uuid, integer, text)', 'EXECUTE'),
  'avaliacao autenticada nao e executavel por anon'
);

-- ============================================================
-- TAREFA 3 — 2FA e autorização de perfil
-- ============================================================

SELECT ok(
  (
    SELECT p.prosecdef
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'reset_my_2fa_verification'
  ),
  'reset_my_2fa_verification e SECURITY DEFINER'
);

SELECT ok(
  (
    SELECT p.prosecdef
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'set_my_2fa_enabled'
  ),
  'set_my_2fa_enabled e SECURITY DEFINER'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.set_my_2fa_enabled(boolean)', 'EXECUTE'),
  'anon nao liga nem desliga 2FA'
);

SELECT ok(
  has_function_privilege('authenticated', 'public.set_my_2fa_enabled(boolean)', 'EXECUTE'),
  'autenticado pode alternar o proprio 2FA via RPC'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.reset_my_2fa_verification()', 'EXECUTE'),
  'anon nao limpa verificacao 2FA'
);

SELECT has_trigger(
  'public', 'profiles', 'trg_block_direct_security_profile_change',
  'trigger de colunas de seguranca do perfil existe'
);

SELECT hasnt_trigger(
  'public', 'profiles', 'trg_block_direct_2fa_profile_change',
  'trigger antiga de 2FA foi substituida'
);

SELECT hasnt_function(
  'public', 'block_direct_2fa_profile_change',
  'funcao antiga da trigger 2FA foi removida'
);

SELECT ok(
  position('public.profiles' in pg_get_functiondef('public.is_partner()'::regprocedure)) = 0,
  'is_partner nao usa profiles.partner_id (autoatribuivel)'
);

SELECT ok(
  position('two_fa_verified_at' in pg_get_functiondef('public.is_admin()'::regprocedure)) > 0,
  'is_admin exige 2FA concluido quando o 2FA esta ativo'
);

-- ============================================================
-- TAREFA 4 — Integridade financeira
-- ============================================================

SELECT has_index(
  'public', 'payment_history', 'ux_payment_history_mp_payment_id',
  'indice unico de mp_payment_id existe (idempotencia)'
);

SELECT ok(
  position('FOR UPDATE' in pg_get_functiondef('public.apply_so_payment(uuid, numeric, text, text)'::regprocedure)) > 0,
  'apply_so_payment trava a linha da OS (sem lost update)'
);

SELECT ok(
  position('FOR UPDATE' in pg_get_functiondef('public.register_so_payment(uuid, numeric, text, text)'::regprocedure)) > 0,
  'register_so_payment tambem trava a linha da OS'
);

SELECT has_trigger(
  'public', 'order_items', 'trg_guard_order_item_financial',
  'guarda financeira do item cobre INSERT e UPDATE'
);

SELECT hasnt_trigger(
  'public', 'order_items', 'trg_block_order_items_payment_status',
  'guarda antiga (so payment_status em UPDATE) foi substituida'
);

SELECT has_trigger(
  'public', 'service_orders', 'trg_guard_so_payment_insert',
  'OS nao pode nascer paga'
);

SELECT has_trigger(
  'public', 'orders', 'trg_guard_order_completion',
  'pedido nao conclui com produto por pagar'
);

SELECT ok(
  (
    SELECT p.prosecdef
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'so_sync_order_item'
  ),
  'so_sync_order_item e SECURITY DEFINER (guarda nao barra a propagacao)'
);

SELECT ok(
  position($$WHEN 'paid'     THEN 'pago'$$ in pg_get_functiondef('public.so_sync_order_item()'::regprocedure)) > 0,
  'sincronizacao converte paid -> pago (CHECK do item e em portugues)'
);

SELECT ok(
  position('payment_received' in (
    SELECT pg_get_constraintdef(c.oid)
    FROM pg_constraint c
    WHERE c.conrelid = 'public.partner_notifications'::regclass
      AND c.conname = 'partner_notifications_type_check'
  )) > 0,
  'CHECK de notificacao aceita payment_received'
);

SELECT ok(
  position('com pagamento registrado' in pg_get_functiondef('public.delete_order_with_items(uuid)'::regprocedure)) > 0,
  'delete_order_with_items recusa pedido com pagamento'
);

-- ============================================================
-- TAREFA 5 — Intenções de pagamento
-- ============================================================

SELECT has_table('public', 'payment_intents', 'tabela de intencoes existe');

SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.payment_intents'::regclass),
  'RLS habilitada em payment_intents'
);

SELECT ok(
  EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.payment_intents'::regclass
      AND conname = 'payment_intents_client_target_key'
      AND contype = 'u'
  ),
  'uma intencao por cliente + alvo (impede duplo clique)'
);

SELECT has_index(
  'public', 'payment_intents', 'ux_payment_intents_idempotency_key',
  'chave de idempotencia e unica'
);

SELECT ok(
  (
    SELECT p.prosecdef FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'acquire_payment_intent'
  ),
  'acquire_payment_intent e SECURITY DEFINER'
);

SELECT ok(
  (
    SELECT p.prosecdef FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'finish_payment_intent'
  ),
  'finish_payment_intent e SECURITY DEFINER'
);

SELECT ok(
  NOT has_function_privilege('anon', 'public.acquire_payment_intent(uuid, text, text, numeric)', 'EXECUTE'),
  'anon nao cria intencao de pagamento'
);

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.finish_payment_intent(uuid, text, text, text)', 'EXECUTE'),
  'cliente nao fecha intencao (so o servidor)'
);

SELECT ok(
  has_function_privilege('service_role', 'public.finish_payment_intent(uuid, text, text, text)', 'EXECUTE'),
  'servidor fecha a intencao'
);

-- ============================================================
-- TAREFA 6 — RPCs de webhook restritas ao servidor
-- ============================================================

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.process_mp_preapproval_webhook(text, text, jsonb)', 'EXECUTE'),
  'cliente nao forja estado de assinatura'
);

SELECT ok(
  NOT has_function_privilege('authenticated', 'public.process_mp_payment_webhook(text, text, text, numeric, jsonb)', 'EXECUTE'),
  'cliente nao forja pagamento aprovado'
);

SELECT ok(
  has_function_privilege('service_role', 'public.process_mp_preapproval_webhook(text, text, jsonb)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.process_mp_payment_webhook(text, text, text, numeric, jsonb)', 'EXECUTE'),
  'webhook (service_role) continua processando os eventos'
);

SELECT * FROM finish();

ROLLBACK;
