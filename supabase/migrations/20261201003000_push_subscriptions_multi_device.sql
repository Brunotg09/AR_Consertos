-- ------------------------------------------------------------
-- push_subscriptions: uma subscription POR DISPOSITIVO
--
-- Sintoma (relato 01/12): "ativado no celular e no PC, só o PC recebe".
-- Causa: idx_push_subs_user_unique (UNIQUE em user_id) + upsert
-- on_conflict=user_id => apenas UMA subscription por usuário, e a
-- última escrita vencia. O celular inscrevia, o PC sobrescrevia e o
-- push só chegava no PC.
--
-- Solução: UNIQUE composto em (user_id, token). O token é o JSON da
-- subscription (endpoint + chaves): o mesmo dispositivo reativando
-- atualiza a própria linha; outro dispositivo cria linha nova. Também
-- cobre troca de conta no mesmo aparelho (mesmo token, user_id novo).
--
-- Seguro: com user_id UNIQUE, não existem pares (user_id, token)
-- duplicados hoje, então o índice novo cria sem falhar. Linhas com
-- token NULL não conflitam (NULL é distinto no índice único).
-- Idempotente: DROP/CREATE IF (NOT) EXISTS.
-- ------------------------------------------------------------

DROP INDEX IF EXISTS public.idx_push_subs_user_unique;

CREATE UNIQUE INDEX IF NOT EXISTS idx_push_subs_user_token_unique
  ON public.push_subscriptions (user_id, token);

COMMENT ON TABLE public.push_subscriptions IS
  'Subscriptions Web Push por dispositivo. UNIQUE (user_id, token): o mesmo aparelho reativa atualizando a própria linha; aparelhos diferentes coexistem.';
