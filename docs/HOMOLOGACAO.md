# Homologação — como revisar e aplicar a migration de segurança

**Arquivo único:** `supabase/migrations/20261130043404_homologacao_segura.sql`
**Correção posterior (30/11):** `supabase/migrations/20261130222850_fix_get_service_net_total_service_role.sql` — aplicar **depois** do arquivo acima (ver seção 7)
**Testes de banco:** `supabase/tests/homologacao_segura_test.sql` (pgTAP)
**Criada por:** `supabase migration new homologacao_segura` (CLI)

> **Atualizado em 30/11:** o arquivo principal **foi aplicado** ao banco (confirmado
> pela guarda `P0001` que ele cria em `get_service_net_total`). A correção da
> **seção 7** continua **pendente de aplicação**. A aplicação é manual e sua.

---

## 1. Antes de qualquer coisa

1. **Backup** do banco (Supabase → Database → Backups, ou `pg_dump`).
2. **Janela de manutenção**: as triggers novas passam a rejeitar escritas que
   hoje são aceitas (ex.: OS nascendo paga). Se algum fluxo antigo depender
   disso, ele vai falhar — é o comportamento desejado, mas convém avisar.
3. **Revisor**: leia a migration inteira. Ela tem comentários por seção
   explicando o motivo de cada mudança.
4. **Não** rode `supabase db push` com o projeto principal linkado sem ter
   lido o diff. O arquivo foi feito para ser aplicado manualmente.

## 2. O que a migration faz

| Seção | Mudança | Risco se não aplicar |
| --- | --- | --- |
| 0 | **Pré-condição**: aborta se houver `mp_payment_id` duplicado | Nenhum dado é alterado |
| 2 | `partners` deixa de ser legível publicamente; view `active_partners_directory` | CPF/endereço/telefone expostos |
| 2 | RPCs de avaliação e métricas com colunas explícitas e guarda de dono | PII e economia do parceiro vazando |
| 3 | RPCs de 2FA, `is_admin()` com 2FA pendente, `is_partner()` sem `profiles.partner_id` | 2FA contornável por API; painel de parceiro forjável |
| 4 | Lock `FOR UPDATE`, índice único, guards de INSERT/UPDATE financeiros | Cobrança dupla, lost update, pagamento forjado |
| 4 | `so_sync_order_item` converte inglês→português | Escrita estourava o CHECK do item |
| 5 | Tabela `payment_intents` + RPCs de idempotência | Dupla cobrança no duplo clique |
| 6 | `process_mp_*` restritas a `service_role` | Estado de assinatura forjável |

### Pontos que exigem sua atenção

- **Pré-condição (Seção 0).** Se existir `mp_payment_id` duplicado em
  `payment_history`, a migration **aborta** informando quantos grupos estão
  duplicados. Reconcilie manualmente e reaplique. Nada é reparado sozinho.
- **`is_partner()` não usa mais `profiles.partner_id`.** Se alguém acessa o
  painel `/parceiro` apenas por esse campo, precisa ser migrado para
  `user_roles.partner_id`. Para descobrir quem seria afetado:

  ```sql
  SELECT pr.id, pr.partner_id
  FROM public.profiles pr
  WHERE pr.partner_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.partners p WHERE p.user_id = pr.id)
    AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = pr.id AND ur.partner_id IS NOT NULL);
  ```

- **Checkout passa a criar OS com `payment_status = 'pending'`.** O valor
  anterior (`'pago'`) violava o CHECK e derrubava o insert.

## 3. Aplicar

```bash
# 1) Backup feito? Então:
# 2) Aplicar o SQL no projeto desejado (SQL Editor do Supabase ou psql)
```

Após aplicar, confira os **smoke checks**:

```sql
-- Política pública de parceiros removida
SELECT COUNT(*) FROM pg_policies
WHERE schemaname='public' AND tablename='partners'
  AND policyname='public_read_active_partners';        -- esperado: 0

-- View segura existe com 4 colunas
SELECT string_agg(column_name, ',' ORDER BY column_name)
FROM information_schema.columns
WHERE table_schema='public' AND table_name='active_partners_directory';
-- esperado: categories,full_name,id,mp_connected

-- RPCs de webhook fechadas para o cliente
SELECT has_function_privilege(
  'authenticated',
  'public.process_mp_payment_webhook(text,text,text,numeric,jsonb)',
  'EXECUTE');                                          -- esperado: false

-- Tabela de intenções criada
SELECT to_regclass('public.payment_intents');          -- esperado: payment_intents
```

## 4. Rollback

A migration não apaga dados. Para reverter, é preciso desfazer os objetos
criados (não há script automático):

```sql
DROP VIEW IF EXISTS public.active_partners_directory;
DROP TABLE IF EXISTS public.payment_intents;
DROP TRIGGER IF EXISTS trg_guard_order_item_financial ON public.order_items;
DROP TRIGGER IF EXISTS trg_guard_so_payment_insert ON public.service_orders;
DROP TRIGGER IF EXISTS trg_guard_order_completion ON public.orders;
DROP TRIGGER IF EXISTS trg_block_direct_security_profile_change ON public.profiles;
DROP INDEX IF EXISTS public.ux_payment_history_mp_payment_id;
-- Recriar a policy pública de parceiros SOMENTE se for imprescindível:
-- CREATE POLICY "public_read_active_partners" ON public.partners FOR SELECT USING (active = true);
```

As funções substituídas (`is_admin`, `is_partner`, `apply_so_payment`,
`so_sync_order_item`, etc.) voltam ao comportamento anterior apenas
reaplicando as migrations antigas correspondentes.

## 5. Checklist de homologação (banco separado)

Rodar com **banco de homologação**, nunca no principal:

- [ ] Aplicar a migration e rodar `supabase test db` (47 asserções pgTAP)
- [ ] PIX: gerar QR, pagar, webhook credita uma única vez
- [ ] Cartão aprovado: crédito aplicado; `payment_intents.status = approved`
- [ ] Cartão em análise: UI mostra "em análise", **não** "aprovado"
- [ ] **Duplo clique** em Pagar: apenas UMA cobrança no MP
- [ ] Recarregar a página e clicar de novo: mesma cobrança (sem duplicar)
- [ ] Webhook com `ts/v1` válido: 200; assinatura adulterada: 401
- [ ] Derrubar a RPC de crédito: webhook devolve 500 e o MP reenvia
- [ ] Pagamento parcial: restante calculado por `amount_paid`
- [ ] Login com 2FA ativo: desafio exigido; API de admin bloqueada sem ele
- [ ] Ativar/desativar 2FA em Minha Conta funciona
- [ ] Login Google (OAuth): sessão persiste após o redirect
- [ ] Parceiro A não lê equipe/valores do parceiro B
- [ ] Cancelar assinatura: MP para de cobrar E o plano local muda
- [ ] Logo da garantia com URL externa é ignorado (sem SSRF)
- [ ] Backup e restauração testados

## 6. Fora desta entrega (continua bloqueando o go-live)

- Política de **reembolso / chargeback / inadimplência** — spec aprovada em
  `docs/superpowers/specs/2026-11-30-pagamentos-regras-negocio-design.md`
- Regra de **trial e transição promocional** — mesma spec (30 dias grátis +
  4×R$ 34,99 → R$ 49,99 a partir da 5ª)
- PWA, crons não financeiros, observabilidade, rate limit distribuído
- Revisão de release em ambiente limpo (as migrations antigas não eram
  versionadas; agora estão visíveis no Git)

## 7. Correção de 30/11 — guarda de `service_role` em `get_service_net_total`

**Arquivo:** `supabase/migrations/20261130222850_fix_get_service_net_total_service_role.sql`
**(idempotente, aplicar DEPOIS do arquivo principal)**

**Sintoma:** com a seção 3 aplicada, `GET /api/partner/service-team` passou a
retornar **500** (`P0001: Não autorizado a ler o valor deste serviço`) — a equipe
nunca carregava na página da OS, nem para o dono.

**Causa:** a função lia só o setting individual `request.jwt.claim.role`, que o
PostgREST deste projeto **não expõe**; sob `service_role` o valor era `''` e a
função tratava o servidor como cliente anônimo (`auth.uid()` nulo) e rejeitava.
Confirmado com probe direto na API usando a chave de serviço.

**Correção:** `COALESCE(auth.role(), current_user)` — mesmo padrão das guardas
irmãs (`apply_so_payment`, `register_so_payment`, `credit_order_item_payment`),
que já funcionam sob `service_role` (`auth.role()` resolve o papel tanto do
setting individual quanto do JSON `request.jwt.claims`). A guarda de
dono/aceitador/membro continua valendo para clientes autenticados.

**Aplicar:**

```bash
# SQL Editor do Supabase (ou psql), após a migration principal
```

**Smoke checks:**

```sql
-- Deve conter a guarda nova
SELECT pg_get_functiondef('public.get_service_net_total(uuid)'::regprocedure);
-- esperado: COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
```

1. Abrir uma OS no portal do parceiro → equipe carrega, sem toast
   "Não foi possível carregar a equipe".
2. Checkout PIX/cartão em teste → sem 500 "Não foi possível iniciar o pagamento"
   (correção de código em `app/api/mercadopago/pay/route.ts`: a intenção passou
   a ser criada com o client da **sessão**, como a RPC `acquire_payment_intent`
   foi desenhada — ela exige `auth.uid()`).

**Rollback:** reaplicar a seção 3 do arquivo principal
(`20261130043404_homologacao_segura.sql`, linhas 95–137).

---

## 8. Regras de pagamento (T1–T12) — ordem de aplicação dos SQLs novos

Spec: `docs/superpowers/specs/2026-11-30-pagamentos-regras-negocio-design.md` ·
Plano: `docs/superpowers/plans/2026-11-30-pagamentos-regras-negocio.md`.

**Nenhuma destas migrações de pagamento foi aplicada ainda.** São idempotentes e
vão **nesta ordem exata** (cada uma depende da anterior), no SQL Editor ou `psql`:

| # | Arquivo | O que faz |
| --- | --- | --- |
| 1 | `20261130043404_homologacao_segura.sql` | já aplicada em 30/11 (contexto) |
| 2 | `20261130222850_fix_get_service_net_total_service_role.sql` + `20261130230645_partner_subscriptions_started_expires.sql` | já aplicadas (contexto) |
| **3** | **`20261201021526_pagamentos_regras_negocio.sql`** (T2) | ledger `payment_events`, colunas de assinatura (`grace_ends_at`, `promo_payments_count`, `mp_transaction_amount`, `trial_ends_at`…), índices, backfill. **Aborta listando IDs** se houver mais de uma assinatura vigente por parceiro — resolver na mão antes de seguir |
| **4** | **`20261201144125_payment_event_rpc.sql`** (T3 + guarda do T4) | RPC `record_payment_event`: saldo derivado do ledger, idempotência por `external_event_key`/`refund_id`, guarda anti-dupla-contagem de `approved` por `(target, mp_payment_id)`, promoção/carência/transição de preço, reativação só dentro da carência |
| **5** | **`20261230000000_manual_payments_ledger.sql`** | cria `order_items.remaining_amount`, grava pagamentos manuais e o crédito síncrono do MP no ledger e evita que webhook sobrescreva pagamento “por fora” anterior |
| **6** | **`20261230000001_enforce_order_item_price_discount.sql`** | trigger do preço autoritativo aplica `discount_percentage` (mesmo preço da vitrine); corrige cobrança a mais em produto com desconto (R$ 68 c/ 8% off: pedido 125,12 × cobrança 136,00) |
| **7** | **`20261230000002_cancel_own_order.sql`** | RPC `cancel_own_order`: cliente cancela pedido simples (dono + pendente + sem itens pagos/parciais + sem OS); DELETE em cascade devolve o estoque via trigger. Só `authenticated` |
| **8** | **`20261201173000_preapproval_ativacao_carencia.sql`** (T5/T7/T10) | `process_mp_preapproval_webhook`: `authorized` grava `launch_offer_used_at` + inicia promoção; `paused`/`rejected` abre carência de 7 dias (primeira data-limite preservada, sem reverter downgrade deliberado). `admin_cancel_partner_subscription` e `admin_set_partner_plan` cancelam **toda** assinatura vigente (o índice parcial da T2 rejeita INSERT com outra vigente). Grants: a RPC de webhook passa a ser só `service_role` |

**Smoke checks após aplicar:**

```sql
-- T2: índices e colunas existem
SELECT indexname FROM pg_indexes WHERE tablename = 'payment_events';
-- esperado: ux_payment_events_external_key, ux_payment_events_refund_id
SELECT column_name FROM information_schema.columns
 WHERE table_name = 'partner_subscriptions'
   AND column_name IN ('grace_ends_at','promo_payments_count',
                       'price_transition_pending','mp_transaction_amount','trial_ends_at');

-- T3: a RPC existe e é a nova (guarda de reativação + dedupe de approved)
SELECT pg_get_functiondef('public.record_payment_event(text,text,text,text,text,text,numeric,text,text,jsonb)'::regprocedure);

-- Manual ledger (30/12): coluna do item e funções com evento no ledger
SELECT column_name FROM information_schema.columns
 WHERE table_name = 'order_items' AND column_name = 'remaining_amount';
SELECT pg_get_functiondef('public.credit_order_item_payment(integer,numeric,text,text,text)'::regprocedure);
SELECT pg_get_functiondef('public.register_so_payment(uuid,numeric,text,text)'::regprocedure);
-- esperado nas duas: INSERT INTO public.payment_events ... 'approved'

-- Preço autoritativo com desconto (30/12)
SELECT pg_get_functiondef('public.enforce_authoritative_order_item_price()'::regprocedure);
-- esperado: CASE WHEN COALESCE(discount_percentage, 0) > 0
--             THEN round(price * (1 - discount_percentage / 100), 2)

-- T5/T7: webhook de preapproval é só service_role e tem a guarda de carência
SELECT pg_get_functiondef('public.process_mp_preapproval_webhook(text,text,jsonb)'::regprocedure);
-- esperado: 'grace_ends_at' com COALESCE + status guardado em ('pending','active','grace_period')
SELECT grantee, privilege_type FROM information_schema.routine_grants
 WHERE routine_name = 'process_mp_preapproval_webhook';
-- esperado: só service_role (sem anon/authenticated)
```

**Smoke de comportamento (homologação):**

1. Webhook `payment approved` de parcela → `promo_payments_count` sobe **1 vez**
   mesmo com reenvio da mesma notificação (ledger deduplica).
2. 4ª aprovação → `price_transition_pending = true` e o webhook tenta o PUT de
   preço (log `[MP/webhook] transição de preço`); falha simulada → flag
   permanece e o cron repete.
3. Preapproval `paused` → `grace_period` com `grace_ends_at = hoje + 7 dias`;
   um segundo `paused` **não** prorroga a data.
4. Pagamento aprovado fora da carência (`grace_ends_at` vencido) → **não**
   reativa (só o ledger é creditado).
5. Reembolso admin maior que o saldo → 400 sem tocar MP; MP fora do ar → 502
   sem escrita local.
6. `GET /api/cron/billing-daily` sem `CRON_SECRET` → 401.

**pgTAP:** `supabase test db` continua **pendente de Docker** — quando o
Docker voltar, rodar junto `homologacao_segura_test.sql` (47 asserções) e
`pagamentos_regras_negocio_test.sql` (26 asserções).
