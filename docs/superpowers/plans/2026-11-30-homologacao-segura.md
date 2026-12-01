# Plano de Implementação — Homologação segura e correções bloqueadoras

**Spec:** `docs/superpowers/specs/2026-11-29-homologacao-segura-design.md`
**Data:** 2026-11-30
**Método de execução:** nesta sessão, tarefa por tarefa, na ordem abaixo.

## Objetivo

Deixar a árvore local pronta para uma release de homologação corrigindo os bloqueadores confirmados de segurança, autenticação e integridade financeira, entregando **um único SQL novo** para o usuário revisar e aplicar.

## Arquitetura da entrega

- **Um arquivo de migration novo**, criado exclusivamente pela CLI (`supabase migration new homologacao_segura`), referenciado abaixo como `MIGRATION`. Nenhum arquivo existente em `supabase/migrations` é alterado.
- Correções de API/frontend em módulos puros pequenos, extraídos dos routes para permitir testes sem rede e sem Supabase.
- Testes unitários no runner do Playwright existente (sem novas dependências), em `tests/unit/*.spec.ts`, executados por um config separado `playwright.unit.config.ts`.
- Testes de banco em `supabase/tests/homologacao_segura_test.sql` (pgTAP), executados somente em Supabase local isolado.
- Nenhum commit, push, deploy ou escrita no banco remoto.

## Restrições globais

1. Não executar migration nem escrita remota. O `.env` aponta para o banco principal; não lê-lo nem usá-lo em comandos.
2. Não criar cobranças reais. Testes de pagamento usam mocks/funções puras.
3. Não rodar E2E (Playwright com navegador) contra o projeto remoto. E2E real fica para etapa posterior com banco separado.
4. Não alterar migrations antigas, nem renumerar a sequência existente nesta etapa.
5. Não instalar dependências novas. Usar `@playwright/test` já presente.
6. Build/typecheck/testes só em ambiente isolado. Se o Docker daemon não estiver disponível, registrar a validação como pendente em vez de rodar no host com credenciais.
7. Cada tarefa termina com `git diff --stat` (somente leitura) e revisão inline; **sem `git add`/`git commit`**.
8. `AGENTS.md` exige ler `node_modules/next/dist/docs/` antes de escrever código, mas esse diretório **não existe** nesta instalação (Next 14.2.35; `generate-agent-files.js` também ausente, provável artefato de `next dev` de outra versão). Antes de escrever/alterar qualquer código Next, tentar `next dev` uma vez para gerar os arquivos de agente; se não gerarem, usar a API já praticada no próprio repositório como referência e registrar a limitação no relatório final.

## Foco de revisão (5 áreas)

1. **Pagamento duplicado / lost update** — duas chamadas concorrentes da mesma intenção usam a mesma chave; `apply_so_payment` não credita duas vezes nem sobrescreve valor parcial. Teste: pgTAP de concorrência e teste unitário do helper de fallback.
2. **Dados históricos já pagos** — as triggers novas não quebram pedidos/OS já `pago`/`pago_parcial`. Teste: pré-condição no MIGRATION que aborta com lista de IDs em vez de alterar dados; casos de transição no pgTAP.
3. **Escapar de RLS via `service_role` ou RPC pública** — nenhuma function privilegiada continua `GRANT EXECUTE` para `anon`/`authenticated`; `service-team`, rating e parceiros públicos não retornam dados de terceiros. Teste: pgTAP de grants e de leitura negativa por papel.
4. **Webhook transitório, duplicado e fora de ordem** — falha de RPC não marca `processed`; reenvio idempotente; tópicos `subscription_*` roteados ao endpoint correto. Teste: unitário com `process`/`markProcessed` injetados.
5. **Compatibilidade com dados existentes** — status em inglês/português na sincronização OS→item, payloads antigos do checkout e clientes antigos sem `clientIntentId`. Teste: tabela de mapeamento pura + pgTAP de sync.

---

## Tarefa 1 — Infraestrutura de teste e helpers puros de webhook

**Arquivos novos**
- `playwright.unit.config.ts`
- `tests/unit/mercadopago-signature.spec.ts`
- `tests/unit/mercadopago-topics.spec.ts`
- `src/lib/mercadopago-webhook-signature.ts`
- `src/lib/mercadopago-topics.ts`

**Arquivos alterados**
- `package.json` (scripts `test:unit`, `test:e2e`)
- `playwright.config.ts` (**obrigatório:** `testDir: "./tests"` engoliria `tests/unit`; adicionar `testIgnore: ["**/tests/unit/**"]` para a suíte E2E não executar os unitários contra navegador/`webServer`)
- `.gitignore` (remover `/supabase` genérico; ignorar apenas artefatos locais: `.next-build/`, `.e2e-cookie`, `supabase/.temp/`, relatórios)
- `scripts/check-encoding.mjs` (excluir `.next-build`)

**Passos**

1. **Falta de script (vermelho):** `npm run test:unit` falha — script inexistente.
2. Criar `playwright.unit.config.ts` sem `webServer` e sem projetos de navegador, `testDir: "./tests/unit"`.
3. Escrever `tests/unit/mercadopago-signature.spec.ts`:
   - `verifyMercadoPagoSignature({secret, signatureHeader, requestId, dataId})` com manifest `id:<id>;request-id:<req>;ts:<ts>;`, HMAC-SHA256 em hex.
   - Cenários: assinatura válida (hex fixo gerado no teste com `crypto` independente), header ausente, `ts` malformado, `v1` de tamanho errado, segredo ausente em produção, `timingSafeEqual` com comprimentos diferentes não lança.
   - `id` alfanumérico é minúsculo no manifest; numérico preserva o valor.
4. Escrever `tests/unit/mercadopago-topics.spec.ts` para `resolveMercadoPagoResource({topic, dataId, action})`:
   - `payment` → `/v1/payments/<id>`; `preapproval` → `/v1/preapprovals/<id>`; `subscription_preapproval` → `/v1/preapprovals/<id>`; `subscription_authorized_payment` → `/authorized_payments/<id>`; tópico desconhecido → `null`.
5. **Verde:** implementar `src/lib/mercadopago-webhook-signature.ts` (`parseSignatureHeader`, `buildMercadoPagoManifest`, `verifyMercadoPagoSignature`) e `src/lib/mercadopago-topics.ts` (`resolveMercadoPagoResource`), seguindo a doc oficial do MP verificada em 2026-11-30.
6. Adicionar scripts ao `package.json`: `"test:unit": "playwright test --config=playwright.unit.config.ts"`, `"test:e2e": "playwright test"`.
7. `npm run test:unit` verde. `git diff --stat` e revisão; sem commit.

## Tarefa 2 — Proteção de dados: parceiros públicos, service-team, rating e métricas

**Arquivos novos**
- `MIGRATION` (criado via `supabase migration new homologacao_segura`)
- `supabase/tests/homologacao_segura_test.sql` (criado via `supabase test new homologacao_segura`)
- `src/lib/partner-public-view.ts`
- `tests/unit/service-team-authz.spec.ts`
- `tests/unit/rating-payload.spec.ts`

**Arquivos alterados**
- `app/api/partner/service-team/route.ts`
- `app/avaliar/[token]/page.tsx`
- `app/parceiro/dashboard/page.tsx`
- `src/components/EquipeValores.tsx` (consumidor da RPC pública, se existir)

**Seção do MIGRATION**

1. `DROP POLICY IF EXISTS public_read_active_partners ON public.partners;` e `REVOKE SELECT ON public.partners FROM anon, authenticated;`
2. Criar `public.public_active_partners` como **view com colunas explícitas** (`security_invoker=false`, `security_barrier=true`): `id, business_name, display_name, slug, category, categories, city, state, logo_url, rating, review_count, active, premium, created_at`. `GRANT SELECT` para `anon, authenticated`. Nada de `cpf`, `address`, `email`, `phone`, `mp_account_id`, `user_id`.
3. `CREATE OR REPLACE FUNCTION public.get_service_net_total(p_order_id uuid) RETURNS numeric` — manter corpo, mas **decisão fechada:** manter `GRANT EXECUTE ... TO authenticated` e acrescentar guarda interna `is_admin() OR EXISTS(parceiro dono da OS = parceiro do chamador)`; falha fecha. O route passa a usar o client da sessão para essa chamada (não o admin), para a guarda ter `auth.uid()`.
4. `CREATE OR REPLACE FUNCTION public.get_partner_performance(p_partner_id uuid)` — exigir `is_admin() OR p_partner_id = (SELECT partner_id FROM profiles WHERE id = auth.uid())`.
5. `CREATE OR REPLACE FUNCTION public.get_service_order_by_rating_token(p_token uuid) RETURNS TABLE(...)` com lista explícita de colunas seguras (`id, service_type, service_description, status, created_at, rating, rating_comment, rated_at, order_id, partner_id, technician_name`). Remover `SETOF service_orders`/`SELECT *`.
6. `CREATE OR REPLACE FUNCTION public.save_service_team(...)` — corrigir a guarda que quebra sob `service_role`: autorizar quando `auth.uid()` é nulo **e** o chamador é `service_role` (verificado por `current_setting('request.jwt.claim.role', true) = 'service_role'`), além do caminho normal de dono/admin.
7. `CREATE OR REPLACE FUNCTION public.submit_service_rating(...)` — exigir dono/parceiro/admin também quando `order_id IS NULL`; transação `BEGIN/EXCEPTION` para envio concorrente idempotente; `GRANT EXECUTE` apenas para quem pode.

**Alterações de app**

1. `app/api/partner/service-team/route.ts`: separar `getPartnerId()`/`requireAdmin()`; exigir `can_read` (dono da OS/ficha, membro da equipe ou admin) **antes** de qualquer SELECT; admin sem linha em `partners` continua funcionando; usar client da sessão para `save_service_team`.
2. `app/avaliar/[token]/page.tsx`: consumir apenas os campos da nova lista de retorno.
3. `app/parceiro/dashboard/page.tsx`: trocar leitura direta de `partners` por `public_active_partners` (ou RPC equivalente) nas partes públicas; verificar demais consumidores via `grep` antes de fechar a tarefa.

**Testes**

- `tests/unit/service-team-authz.spec.ts`: função pura `resolveServiceTeamAccess({callerRole, partnerId, ownerPartnerId, teamPartnerIds, serviceOrderId})` → `{canRead, canEdit}` com matriz de casos (parceiro dono, membro, terceiro, admin, admin sem parceiro, anônimo).
- `tests/unit/rating-payload.spec.ts`: `selectRatingPayload(row)` devolve apenas campos da lista; `SELECT *` futuro não vaza.
- pgTAP em `homologacao_segura_test.sql`: policy `public_read_active_partners` inexistente; `anon` sem `SELECT` em `partners`; view expõe só colunas seguras; `get_service_net_total` negativa para parceiro terceiro; `get_service_order_by_rating_token` sem PII; `save_service_team` funciona sob `service_role`.

**Passos:** red → implementar MIGRATION + app → verde → `git diff --stat` → sem commit.

## Tarefa 3 — 2FA efetivo e cookies do callback

**Arquivos novos**
- `src/lib/two-fa.ts`
- `src/lib/auth-response.ts`
- `tests/unit/two-fa-lifecycle.spec.ts`
- `tests/unit/auth-callback-cookies.spec.ts`
- Seção nova no `MIGRATION` e no pgTAP

**Arquivos alterados**
- `app/login/page.tsx`, `src/lib/logout.ts`, `app/minha-conta/page.tsx`
- `src/lib/partner-api-helpers.ts` (+ todos os routes que usam `requireAdmin`/`requirePartner`)
- `app/api/auth/verify-2fa/route.ts`
- `app/auth/callback/route.ts`
- `supabase/migrations/` — apenas via `MIGRATION`

**Seção do MIGRATION**

1. `CREATE OR REPLACE FUNCTION public.reset_my_2fa_verification()` — `SECURITY DEFINER`, limpa `two_fa_verified_at` do `auth.uid()`; `GRANT` para `authenticated`.
2. `CREATE OR REPLACE FUNCTION public.set_my_2fa_enabled(p_enabled boolean)` — liga/desliga e limpa o timestamp; `GRANT` para `authenticated`.
3. `CREATE OR REPLACE FUNCTION public.complete_my_2fa_verification(p_email text)` — só chamada pelo route com `service_role`; opcional.
4. `CREATE OR REPLACE FUNCTION public.is_admin()` / `public.is_partner()` — exigir `two_fa_verified_at` recente (ex.: < 30 min) quando `two_fa_enabled` estiver ativo; `profiles.partner_id` deixa de contar para `is_partner` (usar `partners.user_id` ativo).
5. `CREATE OR REPLACE TRIGGER`/`BEFORE UPDATE ON public.profiles` — impedir alteração de `partner_id` por usuário comum (espelhar o trigger 2FA existente).

**Alterações de app**

1. `src/lib/auth-response.ts`: `redirectWithSupabaseCookies(location, supabaseResponse)` copiando todos os cookies para a resposta de redirect (Next 14: usar `NextResponse.redirect` e transferir `getAll()`).
2. `app/auth/callback/route.ts`: trocar o `NextResponse.redirect` final por `redirectWithSupabaseCookies` nos três ramos (`exchangeCodeForSession`, `verifyOtp`, erro).
3. `src/lib/two-fa.ts`: helpers puros `shouldRequireTwoFaChallenge({enabled, verifiedAt, now})` e `formatTwoFaChallenge(...)`.
4. `app/login/page.tsx` e `src/lib/logout.ts`: chamar `reset_my_2fa_verification()` após `signInWithPassword` e antes de `signOut`.
5. `app/minha-conta/page.tsx`: ativar/desativar via `set_my_2fa_enabled` em vez de `UPDATE` direto.
6. `src/lib/partner-api-helpers.ts`: `requireAdmin()` e `requirePartner()` passam a exigir desafio 2FA válido (consultar `profiles` via client da sessão; fail-closed em erro de leitura). Auditar todos os `grep -r "requireAdmin\|requirePartner" app/api` e aplicar o mesmo guard nos routes que não os usam mas expõem dados privilegiados (mínimo: `service-team`, `warranty`, `os/generate`, `faturamento`, `clientes`, `metas`).
7. `app/api/auth/verify-2fa/route.ts`: retornar 500/503 explícito quando `SUPABASE_SERVICE_ROLE_KEY` faltar, sem simular sucesso.

**Testes**

- `two-fa-lifecycle.spec.ts`: matriz `{enabled, verifiedAt, now}` → `requireChallenge`; login limpa; logout limpa; ativação via RPC.
- `auth-callback-cookies.spec.ts`: `redirectWithSupabaseCookies` preserva `Set-Cookie` de sessão (chamar com `Response` fake e checar headers).
- pgTAP: `reset_my_2fa_verification` limpa o próprio timestamp e não o de terceiro; `is_admin()` falso com 2FA pendente; `is_partner()` ignora `profiles.partner_id` forjado; trigger bloqueia autoatribuição de `partner_id`.

**Passos:** red → implementar → verde → `git diff --stat` → sem commit.

## Tarefa 4 — Integridade financeira no banco e checkout sem confirmação otimista

**Arquivos novos**
- Seção nova no `MIGRATION` e no pgTAP
- `src/lib/order-status.ts`
- `tests/unit/order-status.spec.ts`
- `tests/unit/checkout-no-optimistic-confirmation.spec.ts`

**Arquivos alterados**
- `app/checkout/page.tsx`
- `src/components/checkout/ProductPaymentModal.tsx`
- `src/components/PaymentDialog.tsx`

**Seção do MIGRATION**

1. `BEFORE INSERT OR UPDATE ON public.order_items` — ignorar/validar `payment_status`, `amount_paid`, `payments`, `payment_confirmed` vindo de cliente (`current_setting('request.jwt.claim.role') <> 'service_role'` e não-admin): em INSERT, forçar estado inicial pendente; em UPDATE, bloquear transição para pago sem o marcador de RPC.
2. `BEFORE INSERT OR UPDATE ON public.service_orders` — regra equivalente (`paid`, `partial`, `amount_paid`).
3. `BEFORE UPDATE ON public.orders` — exigir pagamento de **todos** os itens (incluindo produto) antes de `status='concluido'`; validar transições permitidas (`pending → paid/cancelled`, etc.); proteger `payment_confirmed`.
4. `CREATE OR REPLACE FUNCTION public.delete_order_with_items(p_order_id uuid)` — somente dono/admin, apenas pedido próprio, não pago e itens não pagos; senão `RAISE`.
5. `CREATE OR REPLACE FUNCTION public.apply_so_payment(...)` — `SELECT ... FOR UPDATE` na OS; unicidade por `mp_payment_id`; cálculo do novo valor a partir do lock; `GRANT` restrito.
6. `CREATE OR REPLACE TRIGGER` de sync OS→item mapeando `paid→pago`, `partial→pago_parcial`, `pending→pendente` (e revertido).
7. `CREATE TABLE IF NOT EXISTS public.payment_intents` (ver Tarefa 5) pode ser criada aqui se preferir coesão — **decisão: criar na Tarefa 5** para manter esta tarefa focada em triggers.
8. `partner_subscriptions`: `ALTER TABLE ... ADD COLUMN IF NOT EXISTS started_at timestamptz, expires_at timestamptz, grace_period integer;` + `CHECK` atualizado para aceitar os estados usados pelo código (`pending, active, paused, cancelled, expired` + `canceled` normalizado).
9. Constraint de notificação: `ALTER TABLE ... DROP CONSTRAINT IF EXISTS partner_notifications_type_check;` e recriar incluindo `payment_received`.
10. Pré-condição de dados: bloco `DO $$` que, se existir `payment_history` com `mp_payment_id` duplicado ou OS/item pago sem pagamento correspondente, `RAISE EXCEPTION` com IDs (sem PII) e instrução de reconciliação — **aborta antes de qualquer mudança**.

**Alterações de app**

1. `app/checkout/page.tsx`: remover `payment_status: "pago"`/`amount_paid: serviceTotal` do INSERT de OS avulso; usar `pending`/`pendente` conforme o schema; criar assinatura de cliente como `pending` com preço vindo de catálogo validado no servidor (novo pequeno route `app/api/checkout/subscription/route.ts` se necessário — usar RPC `create_pending_subscription`).
2. `src/components/checkout/ProductPaymentModal.tsx` e `app/checkout/page.tsx`: não chamar `onComplete`/enviar `order_confirmation` antes da confirmação do gateway; distinguir "pagar depois" (pedido pendente, sem e-mail de confirmação de pagamento).
3. `src/components/PaymentDialog.tsx`: exigir `cardToken`; mapear `approved/pending/rejected` do gateway para a UI (não afirmar aprovação só por `res.ok`).
4. `src/lib/order-status.ts`: `mapServiceStatusToItemStatus`, `canTransitionOrderStatus`, `isOrderPayable` — puros.
5. Gerar `clientIntentId` (`crypto.randomUUID()`) persistido no estado do checkout e repassado ao `/pay` (Tarefa 5); aqui basta passar o campo adiante.

**Testes**

- `order-status.spec.ts`: mapeamentos e transições; `isOrderPayable` com item produto pago/pendente.
- `checkout-no-optimistic-confirmation.spec.ts`: função pura `shouldSendOrderConfirmation({paymentStatus, gatewayStatus})` retorna false para `pending`, `pay-later`, `rejected`.
- pgTAP: INSERT de cliente com `payment_status='pago'` é neutralizado; `concluido` com produto pendente é rejeitado; `delete_order_with_items` nega pedido pago; sync de OS `paid` gera item `pago`; pré-condição aborta com duplicados.

**Passos:** red → implementar → verde → `git diff --stat` → sem commit.

## Tarefa 5 — Intenções de pagamento idempotentes e rota `/pay`

**Arquivos novos**
- Seção nova no `MIGRATION` e no pgTAP
- `src/lib/payment-intent.ts`
- `src/lib/mercadopago-payment.ts`
- `tests/unit/payment-intent.spec.ts`
- `tests/unit/payment-split-fallback.spec.ts`

**Arquivos alterados**
- `app/api/mercadopago/pay/route.ts`

**Seção do MIGRATION**

1. `CREATE TABLE IF NOT EXISTS public.payment_intents`:
   - `id uuid PK default gen_random_uuid()`
   - `client_intent_id uuid NOT NULL`
   - `user_id uuid NOT NULL`
   - `target_type text NOT NULL CHECK (target_type IN ('order_item','service_order','subscription'))`
   - `target_id uuid NOT NULL`
   - `amount numeric(12,2) NOT NULL CHECK (amount > 0)`
   - `mp_idempotency_key text NOT NULL UNIQUE`
   - `status text NOT NULL CHECK (status IN ('created','processing','approved','rejected','failed'))`
   - `mp_payment_id text UNIQUE`
   - `error text`, `created_at`, `updated_at`
   - `UNIQUE (client_intent_id, target_id)`
   - RLS habilitada; policies: dono lê/insere; `service_role` tudo.
2. `CREATE OR REPLACE FUNCTION public.acquire_payment_intent(p_client_intent_id uuid, p_target_type text, p_target_id uuid, p_amount numeric)` → `SECURITY DEFINER`, `auth.uid()` obrigatório, faz `INSERT ... ON CONFLICT (client_intent_id, target_id) DO UPDATE SET updated_at = now() WHERE payment_intents.status IN ('created','failed','rejected') RETURNING ...`; gera `mp_idempotency_key` estável = `sha256(user_id || target_type || target_id || amount)`. Se existir intent `approved`/`processing`, retorna o existente (mesma chave). `GRANT EXECUTE` para `authenticated`.
3. `CREATE OR REPLACE FUNCTION public.finish_payment_intent(p_intent_id uuid, p_status text, p_mp_payment_id text)` — só `service_role`; valida transição.
4. `ALTER TABLE public.payment_history ADD COLUMN IF NOT EXISTS payment_intent_id uuid REFERENCES payment_intents(id);` + `CREATE UNIQUE INDEX IF NOT EXISTS ... ON payment_history (mp_payment_id) WHERE mp_payment_id IS NOT NULL;` (com pré-condição de duplicados já tratada na Tarefa 4).
5. Reforçar `apply_so_payment` com `FOR UPDATE` (já na Tarefa 4) e checagem de `payment_intent_id`.

**Alterações de app**

1. `src/lib/payment-intent.ts`: `createClientIntentId()` (UUID), `deriveIdempotencyKey(...)` puro, `shouldReuseIntent(existing)`.
2. `src/lib/mercadopago-payment.ts`:
   - `createPaymentWithSplitFallback({payload, idempotencyKey, createImpl})` → tenta com split; se falhar, refaz **sem split com a MESMA chave** e retorna `{ok, status, payment, usedFallback}`. A resposta HTTP reflete o resultado efetivo (nunca recusa após cobrança criada).
   - `allocatePaymentAcrossItems(items, amount)` — desconta `amount_paid` dos parciais; distribui apenas o restante; nunca distribui o valor integral a cada item.
   - `getRemainingOrderTotal(items)` — inclui parciais.
3. `app/api/mercadopago/pay/route.ts`:
   - Fail-fast: se `createAdminSupabase()` for `null` em produção, retornar 503 **antes** de chamar o MP.
   - Obter intent via `acquire_payment_intent` antes do `fetch` ao MP; usar `mp_idempotency_key` no header `X-Idempotency-Key`.
   - `AbortSignal.timeout(...)` nas chamadas externas.
   - Propagar erro de `credit_order_item_payment`/`apply_so_payment` (não retornar `ok: true` com baixa falhada); em falha local pós-cobrança, marcar intent `failed` com erro e deixar o webhook reparar.
   - Repassar `payment_intent_id` às RPCs de crédito.
4. Frontend (`app/checkout/page.tsx`, `ProductPaymentModal.tsx`, `app/historico/page.tsx` + `PaymentDialog.tsx`): gerar e persistir `clientIntentId` por intenção (localStorage por pedido, limpar ao concluir) e enviá-lo em todas as tentativas.

**Testes**

- `payment-intent.spec.ts`: mesma intenção → mesma chave; mudança de valor → nova chave; intent `approved` é reaproveitado; rejeitado permite nova tentativa com nova chave.
- `payment-split-fallback.spec.ts`: split falha → fallback usa a mesma chave e retorna `ok:true`; split falha e fallback falha → `ok:false`; `allocatePaymentAcrossItems` com parciais; `getRemainingOrderTotal` com parcial.
- pgTAP: duas chamadas concorrentes de `acquire_payment_intent` devolvem a mesma chave; `finish_payment_intent` com `service_role` funciona e sem ele falha; índice único de `mp_payment_id` impede duplicata; RLS do `payment_intents` nega leitura de terceiro.

**Passos:** red → implementar → verde → `git diff --stat` → sem commit.

## Tarefa 6 — Webhook Mercado Pago: assinatura, tópicos, retry e assinaturas

**Arquivos novos**
- `src/lib/mercadopago-webhook-processor.ts`
- `tests/unit/webhook-retry.spec.ts`
- `tests/unit/cancellation.spec.ts`
- Seção nova no `MIGRATION` e no pgTAP

**Arquivos alterados**
- `app/api/mercadopago/webhook/route.ts`
- `app/api/partner/plans/subscribe/route.ts`
- `app/api/partner/plans/cancel/route.ts`
- `app/api/admin/partners/[id]/plan/cancel/route.ts`
- `app/api/mercadopago/callback/route.ts`

**Seção do MIGRATION**

1. `CREATE OR REPLACE FUNCTION public.process_mp_preapproval_webhook(...)` e `public.process_mp_payment_webhook(...)`:
   - No topo: `IF current_setting('request.jwt.claim.role', true) <> 'service_role' THEN RAISE EXCEPTION 'service_role required';`
   - `REVOKE EXECUTE ON FUNCTION ... FROM anon, authenticated;` + `GRANT ... TO service_role;`
   - Normalizar status `cancelled`/`canceled`.
   - `admin_cancel_partner_subscription` — permitir chamada por `service_role` (não depender de `is_admin()` humano).
2. Colunas/estados de `partner_subscriptions` já na Tarefa 4.

**Alterações de app**

1. `src/lib/mercadopago-webhook-processor.ts`:
   - `processMercadoPagoWebhook({secret, signatureHeader, requestId, topic, dataId, action, fetchResource, processEvent, markProcessed, logError, isProduction})`:
     - valida assinatura (Tarefa 1) → 401 sem processar;
     - resolve recurso (Tarefa 1) → `fetchResource`;
     - chama `processEvent`; em erro: **não** chama `markProcessed`, grava erro sanitizado, retorna 500 (retry);
     - em sucesso: `markProcessed` e retorna 200.
2. `app/api/mercadopago/webhook/route.ts`: usar o processor; rotear `payment`, `preapproval`, `subscription_preapproval`, `subscription_authorized_payment` (este último consultando `/authorized_payments/{id}`); `timingSafeEqual` sempre com comprimentos iguais (helper já trata).
3. `app/api/partner/plans/cancel/route.ts`: enviar `{"status":"canceled"}`, verificar `mpRes.ok` antes do cancelamento local, propagar erro; idempotente.
4. `app/api/admin/partners/[id]/plan/cancel/route.ts`: chamar o cancelamento remoto via token do parceiro (`partner_mp_tokens`) antes da RPC local; se não houver token, 409 com instrução.
5. `app/api/mercadopago/callback/route.ts`: falha ao persistir `partner_mp_tokens`/`mp_account_id` → `mp=error` (nunca `mp=connected`); validar `mp_account_id` numérico.
6. `app/api/partner/plans/subscribe/route.ts`: incluir `external_reference` estável e chave de idempotência no create de preapproval (trial/promo **fora** desta etapa — não alterar a regra promocional).

**Testes**

- `webhook-retry.spec.ts`: assinatura inválida → 401 e `processEvent` não chamado; `processEvent` lança → `markProcessed` **não** chamado e status 500; sucesso → `markProcessed` chamado; reenvio idempotente (segunda chamada com mesmo evento já processado não duplica crédito — injetar `processEvent` que conta chamadas).
- `cancellation.spec.ts`: payload usa `canceled`; `mpRes.ok=false` → não cancela local; `mpRes.ok=true` → cancela local uma vez (idempotente).
- pgTAP: `process_mp_*` inexecutável por `authenticated`/`anon`; `admin_cancel_partner_subscription` aceita `service_role`; constraint aceita `payment_received`.

**Passos:** red → implementar → verde → `git diff --stat` → sem commit.

## Tarefa 7 — Notificações anti-spoofing e SSRF do logo

**Arquivos novos**
- `src/lib/warranty-logo.ts`
- `src/lib/notification-authz.ts`
- `tests/unit/warranty-logo.spec.ts`
- `tests/unit/notification-authz.spec.ts`
- Seção nova no `MIGRATION` (se precisar de RPC de participação) e no pgTAP

**Arquivos alterados**
- `src/lib/notify-server.ts`
- `app/api/notifications/chat/route.ts`
- `app/api/notifications/event/route.ts`
- `app/api/partner/warranty/generate/route.ts`
- `app/historico/page.tsx` (remover chamada client-side de `payment_received`)

**Alterações**

1. `notification-authz.ts`: `resolveNotificationPermission({callerId, callerRole, sessionId, sessionMembers, eventType, orderOwnerIds, partnerIds})` — puro; deriva `sender` do servidor; restringe `payment_received` a `service_role`/webhook; valida participação na sessão.
2. `app/api/notifications/chat/route.ts`: remover aceitação de `sender` do corpo; validar participação em `sessionId`; erro 403.
3. `app/api/notifications/event/route.ts`: remover `payment_received` dos tipos aceitos; validar vínculo + papel; não usar valor vindo do cliente para notificação financeira.
4. `src/lib/notify-server.ts`: derivar remetente do servidor; não confiar em payload do chamador para valores financeiros.
5. `app/historico/page.tsx`: remover disparo client-side de `payment_received` (o webhook passa a ser a única origem).
6. `warranty-logo.ts`: `resolveWarrantyLogoUrl(candidate, {allowedHost, allowedPathPrefixes})` → só `https` + host igual ao projeto Supabase (derivado de `NEXT_PUBLIC_SUPABASE_URL`) + prefixo `/storage/v1/object/`; `null` caso contrário. `fetch` só em URL validada, com `AbortSignal.timeout`, `redirect: "manual"` e limite de tamanho.
7. `app/api/partner/warranty/generate/route.ts`: usar o helper; template sem logo válido usa o logo padrão do sistema.

**Testes**

- `warranty-logo.spec.ts`: host interno (`169.254.169.254`, `localhost`), `http:`, redirect externo, path fora do bucket → rejeitado; URL do bucket aceita.
- `notification-authz.spec.ts`: matriz de papéis/tipos; `payment_received` sempre negado a cliente/parceiro; sender sempre derivado.
- pgTAP: se criada RPC de participação, verificar leitura negativa de sessão de terceiro.

**Passos:** red → implementar → verde → `git diff --stat` → sem commit.

## Tarefa 8 — Validação isolada, roteiro de aplicação e documentação

**Arquivos novos**
- `docs/HOMOLOGACAO.md` (roteiro passo a passo para o usuário)
- Relatório `docs/HOMOLOGACAO_RESULTADOS.md` (data, SHA, comandos, resultados, pendências)

**Arquivos alterados**
- `docs/PENDENCIAS.md` (marcar itens verificados/pendentes com data)
- `README.md` (versão do Next e rota do painel corrigidos)

**Passos**

1. Verificar isolamento: `docker info` (daemon). Se indisponível, **não** rodar `supabase start` nem testes de banco; registrar como pendente. Não usar `.env` em nenhum comando.
2. Rodar, nesta ordem, e registrar saída:
   - `npm run check:encoding`
   - `npm run lint`
   - `npm run typecheck`
   - `npm run test:unit`
   - `npm run build` (sem rede; se o build exigir Supabase, usar env fictício em processo isolado — nunca o `.env` real)
3. Se o Docker estiver disponível: `supabase start` (local) → `supabase db reset` **apenas** no local → `supabase test db` → aplicar `MIGRATION` no local → `supabase test db` de novo → verificar pré-condição de dados.
4. Escrever `docs/HOMOLOGACAO.md`:
   - pré-requisitos (backup, janela, revisor);
   - leitura do `MIGRATION` (o que muda, o que aborta);
   - ordem: backup → aplicar → smoke checks (`pg_policies`, grants, `payment_received`) → rollback (`DROP`/reverter seções listadas);
   - checklist de homologação com banco separado: PIX, cartão, webhook `ts/v1`, retry, duplo clique, 2FA, OAuth, estoque, comissões, backup/restauração.
5. Atualizar `docs/PENDENCIAS.md` e `README.md`.
6. Final: `git status --short` (sem staging), relatório final em português com bloqueadores restantes (promoção/trial, reembolsos, PWA, crons, observabilidade, rate limit distribuído, revisão de release limpa).

---

## Critérios de aceite globais

- Todos os 5 focos de revisão cobertos por teste automatizado verde em ambiente isolado, ou explicitamente pendentes com motivo.
- `MIGRATION` é o único arquivo novo de banco, criado pela CLI, idempotente, sem alterar migrations antigas, sem tocar em dados reais.
- Nenhum commit, nenhum push, nenhum acesso de escrita ao Supabase remoto, nenhuma cobrança real.
- Nenhum `SELECT *` público, nenhuma RPC privilegiada executável por `authenticated`/`anon`, nenhum `payment_status` forjável por cliente.
- Relatório final lista o que ficou pronto, o que depende do usuário aplicar o SQL e o que ainda impede o go-live.
