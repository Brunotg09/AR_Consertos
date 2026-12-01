# Plano — Reembolso, chargeback, inadimplência, trial e promoção

**Spec:** `docs/superpowers/specs/2026-11-30-pagamentos-regras-negocio-design.md` (aprovada)
**Data:** 2026-11-30
**Status:** aguardando aprovação do plano — nenhuma tarefa inicia antes dela

## Restrições globais (valem para todas as tarefas)

- **Sem commit, push, deploy** ou alteração de credenciais. No lugar de `git commit`, a verificação de etapa é `git diff --stat` (o skill pede commits; a restrição do usuário prevalece).
- **Nenhum SQL é aplicado.** As migrations são criadas com `supabase migration new` e revisadas; a aplicação é manual, em banco de homologação, pelo usuário.
- O banco Supabase configurado é o principal: **nenhuma escrita remota nele** durante testes. Webhooks e cron rodam apenas contra mocks.
- **Nenhuma cobrança real.** Preapprovals, refunds e `PUT` de preço só em ambiente de teste do MP (credenciais de teste) ou mock.
- Testes e build rodam com env fictício, sem segredos e sem rede externa.
- `docs/HOMOLOGACAO_RESULTADOS.md` e `docs/PENDENCIAS.md` são atualizados no final.

## Contexto para quem executa

- Stack: Next.js App Router + TypeScript, Supabase (Postgres/RLS/RPC), Vitest (unit), pgTAP (integration), Mercado Pago SDK v2.
- Padrões existentes: rotas em `app/api/**/route.ts` com `getPartnerId`/`admin` de `src/lib/partner-api-helpers.ts`; SDK em `src/lib/mercadopago.ts`; sanitização de webhook em `src/lib/mercadopago-webhook.ts`; roteamento de topics em `src/lib/mercadopago-topics.ts`; regras puras em `src/lib/*.ts` testadas em `tests/unit/`.
- Webhook atual: `app/api/mercadopago/webhook/route.ts` → resolve recurso via `resolveResourcePath` → `process_mp_payment_webhook` / `process_mp_preapproval_webhook` (RPCs de `supabase/migrations/20261122000008_...sql`).
- Cron atual: `app/api/mercadopago/cron/promo-transition/route.ts` (protegido por `CRON_SECRET`); `vercel.json` tem um único cron.
- **Limitação de ambiente:** o pgTAP só roda com Docker disponível (hoje indisponível). As tarefas de banco ficam com as verificações que dependem de Docker marcadas como pendência explícita em `docs/PENDENCIAS.md`.

## Ordem e dependências

```text
T1 regras puras  ─┐
T2 migration SQL ─┼─> T3 RPC de ledger ─┬─> T4 webhook
                  │                    ├─> T5 subscribe/trial
                  │                    ├─> T6 preço promocional + cron
                  │                    ├─> T7 inadimplência
                  │                    ├─> T8 reembolso admin
                  │                    └─> T9 chargeback
                  └─> T10 cortesia ────────────────┐
T11 cron único + vercel.json <────────────────────┘
T12 validação final + docs
```

---

## T1 — Regras puras de cobrança e assinatura

**Arquivos**
- Criar `src/lib/billing-rules.ts`
- Criar `tests/unit/billing-rules.test.ts`

**Interface (valores vindos da spec)**

```ts
export const OFFER = {
  trialDays: 30,
  promoPrice: 34.99,   // R$
  fullPrice: 49.99,    // R$
  promoPayments: 4,    // encerra após a 4ª aprovação
} as const;

export type SubStatus =
  | "pending" | "active" | "grace_period"
  | "paused" | "cancelled" | "expired";

/** benefício vigente: Premium apenas em active/grace_period */
export function benefitFor(status: SubStatus): "premium" | "basico";

export type LedgerInputs = {
  approved: number;      // soma de eventos approved
  reversed: number;      // soma de refunded + chargeback
  total: number;         // total do alvo
};
/** saldo = aprovado - reembolsado - chargeback, limitado a [0, total] */
export function paidBalance(l: LedgerInputs): number;

export type OrderPaymentState =
  | "pending" | "partial" | "paid" | "refunded";
/** zero sem pagamento → pending; saldo total → paid; parcial → partial;
 *  saldo zero com reversão → refunded */
export function paymentStateFor(l: LedgerInputs): OrderPaymentState;

/** true quando a contagem atingiu promoPayments (precisa de PUT p/ 5ª) */
export function priceTransitionDue(promoPaymentsCount: number): boolean;

/** contagem só cresce em approved distinto; nunca em authorized/rejected/reenvio */
export function nextPromoCount(current: number, eventType: string): number;

/** carência: primeira data-limite preservada (nunca prorroga) */
export function graceDeadline(current: Date | null, now: Date): Date;

/** true quando grace_ends_at já passou (downgrade devido) */
export function graceExpired(graceEndsAt: Date | null, now: Date): boolean;

/** reembolso só até o saldo pago; valor inválido → erro */
export function assertRefundAmount(amount: number, balance: number): void;
```

**Testes** (`tests/unit/billing-rules.test.ts`)

- `OFFER` reflete 30 / 34.99 / 49.99 / 4.
- `benefitFor`: premium em `active` e `grace_period`; basico nos demais 4.
- `paidBalance`: normal, reversão maior que aprovado (limita a 0), saldo acima do total (limita a `total`), zero.
- `paymentStateFor`: os 4 estados + `approved=0, reversed=0`.
- `priceTransitionDue`: 3 → false, 4 → true, 5 → true.
- `nextPromoCount`: `approved` incrementa; `authorized`/`rejected`/`refunded`/reenvio não incrementam; nunca decrementa.
- `graceDeadline`: primeira chamada fixa a data; chamadas posteriores não prorrogam.
- `graceExpired`: antes, exato no limite (não expirou), depois.
- `assertRefundAmount`: aceita ≤ saldo, rejeita > saldo, 0 e negativo.

**Verificação:** `npm run lint`, `npx vitest run tests/unit/billing-rules.test.ts`.
**Critério de aceite:** todas as regras numéricas da spec são puras e cobertas sem banco.

---

## T2 — Migration do ledger e das assinaturas

**Arquivos**
- Criar via `npx supabase migration new pagamentos_regras_negocio` (gera `supabase/migrations/<ts>_pagamentos_regras_negocio.sql`).
- **Não** alterar `20261130043404_homologacao_segura.sql`.

**Conteúdo do SQL (idempotente: `IF NOT EXISTS` / `DROP … IF EXISTS` guardado)**

1. **Tabela `payment_events`** (append-only):
   - `id uuid pk default gen_random_uuid()`
   - `provider text not null default 'mercadopago'`
   - `mp_payment_id text not null`
   - `event_type text not null check in ('approved','rejected','refunded','chargeback')`
   - `target_type text not null check in ('order_item','order','service_order','partner_subscription')`
   - `target_id text not null`
   - `amount numeric(12,2) not null check (amount >= 0)`
   - `external_event_key text not null unique` ← idempotência
   - `refund_id text` ← `create unique index … (refund_id) where refund_id is not null`
   - `actor_user_id uuid null`, `reason text null` (ação administrativa)
   - `payload jsonb not null` (sanitizado, sem cartão/token/PII)
   - `occurred_at timestamptz not null`, `created_at timestamptz not null default now()`
   - `split_recovery_amount numeric(12,2) not null default 0` (conciliação manual)
2. **Trigger `payment_events` append-only:** `BEFORE UPDATE OR DELETE` → `RAISE EXCEPTION` (exceto `service_role` via `current_setting('request.jwt.claims'::text, true)` — mesmo padrão do guard de `managed_increment_stock`).
3. **Colunas novas em `partner_subscriptions`:** `grace_ends_at`, `promo_payments_count int not null default 0`, `price_transition_pending boolean not null default false`, `mp_transaction_amount numeric(12,2)`, `trial_ends_at`. **`started_at` e `expires_at` JÁ existem** — criadas pela migration de correção `20261130230645_partner_subscriptions_started_expires.sql` (aplicada antes deste plano); manter `IF NOT EXISTS` por segurança.
4. **CHECK de status corrigido:** `in ('pending','active','grace_period','paused','cancelled','expired')` — remove o conflito atual com `grace_period`.
5. **Índice parcial único:** `unique (partner_id) where status in ('pending','active','grace_period')` (uma assinatura vigente por parceiro).
6. **`payment_intents.status` CHECK** expandido: `+ 'partially_refunded','refunded','chargeback'`.
7. **`partners.launch_offer_used_at timestamptz null`** (marcação na autorização do 1º preapproval).
8. **Backfill idempotente:**
   - marca `launch_offer_used_at` para parceiros com qualquer preapproval autorizado/histórico;
   - popula `mp_transaction_amount` a partir do valor conhecido no MP (34.99/49.99) quando inferível;
   - insere `payment_events` de `approved` a partir de `payment_history` com chave determinística `backfill:<payment_history.id>`;
   - emite relatório de divergências (saldo local sem evento) via `RAISE NOTICE`, sem reparo automático.
9. **Pré-condições com abort:** se houver >1 assinatura vigente por parceiro ou dados que impeçam o índice único, `RAISE EXCEPTION` com a lista de IDs. **Sem reparo automático.**
10. **Grants:** `payment_events` sem `update/delete` para `authenticated`; `insert` apenas via `service_role`.

**Verificação:** revisão manual do SQL + `npx supabase db lint` (se disponível offline). pgTAP fica em T3.
**Critério de aceite:** SQL idempotente, aborta com IDs na duplicidade, não toca dados existentes além do backfill declarado.

---

## T3 — RPC do ledger (`record_payment_event`)

**Arquivos**
- Adicionar à migration da T2 (mesmo arquivo, antes do `commit` do backfill) ou, se preferir separar, nova migration `payment_event_rpc`.
- Criar `supabase/tests/pagamentos_regras_negocio_test.sql` (pgTAP).

**Função**

```sql
record_payment_event(
  p_provider, p_mp_payment_id, p_event_type, p_target_type, p_target_id,
  p_amount, p_external_event_key, p_refund_id, p_payload
) returns payment_events
```

Comportamento:
1. `SECURITY INVOKER` + `to_regprocedure` guard + `authenticated`/`service_role` (mesmo padrão da migration anterior).
2. **Idempotência:** `insert … on conflict (external_event_key) do nothing`; se já existir, retorna a linha existente e **não** reaplica efeitos. Para `refund_id` repetido, idem.
3. Recalcula saldos derivados dos eventos do alvo (`approved - refunded - chargeback` limitado a `[0, total]`) e grava o estado no alvo:
   - `service_orders.payment_status` / `order_items.payment_status` (`paid|partial|paid|refunded` ↔ `pendente|pago_parcial|pago|cancelado`);
   - `order_items.amount_paid` = saldo derivado (nunca negativo);
   - `payment_intents.status`/`amount_paid` correspondentes.
4. Para `target_type = 'partner_subscription'`: chama a regra de transição (T1) — incrementa `promo_payments_count` **só** em `approved`, renova `current_period_start/end` idempotentemente, limpa `grace_ends_at` em aprovação dentro da carência, e sinaliza `price_transition_pending` quando `priceTransitionDue`.
5. Se o evento for `refunded`/`chargeback`, grava `split_recovery_amount` no evento (parcela do split) para conciliação manual.
6. Registra `payment_history` para cobranças aprovadas (compatibilidade com o caminho atual).

**pgTAP** (`plan` + asserções novas, ajustar a contagem total e manter `20261130043404` intacto):
- reenvio da mesma chave não cria segundo evento nem muda saldo;
- dois reembolsos parciais distintos viram dois eventos;
- saldo nunca negativo com reversão maior que o aprovado;
- índice único impede 2 assinaturas vigentes;
- `approved` incrementa promoção; `authorized` não;
- `authenticated` não consegue `update/delete` em `payment_events`;
- duas chamadas concorrentes da mesma chave geram um evento.

**Pendência:** executar pgTAP quando o Docker estiver disponível (registrar em `docs/PENDENCIAS.md`).

---

## T4 — Webhook: ingestão de eventos de pagamento

**Arquivos**
- Editar `app/api/mercadopago/webhook/route.ts`
- Criar `src/lib/payment-event-mapper.ts`
- Editar `src/lib/mercadopago-topics.ts` (aceitar topic `chargeback`/disputa)
- Criar `tests/unit/payment-event-mapper.test.ts`

**Mapper (puro)**

```ts
export type PaymentEventType = "approved" | "rejected" | "refunded" | "chargeback";

/** normaliza status do MP → tipo de evento; null se irrelevante */
export function mapPaymentStatus(status: string, amountInfo?): PaymentEventType | null;

/** chave externa: notification id quando existe; senão fingerprint
 *  canônico do recurso (id, topic, action, status, amount, date_last_updated) */
export function buildExternalEventKey(input: {
  notificationId?: string | null;
  resourceId: string; topic: string; action?: string | null;
  status?: string | null; amount?: number | null;
  dateLastUpdated?: string | null;
}): string;

/** chargeback sem amount → reverter saldo restante + flag de revisão */
export function resolveReversalAmount(reported: number | null, remainingBalance: number): {
  amount: number; needsReview: boolean;
};
```

**Rota**
- `payment` com `approved|rejected|refunded|partially_refunded|charged_back` → resolve alvo (item/pedido/OS/assinatura) → `record_payment_event` (T3) **em vez de** chamar as RPCs antigas de crédito no mesmo request (evita dupla contagem; as RPCs antigas permanecem para compatibilidade/rollback).
- Topic de disputa/chargeback → `record_payment_event(event_type='chargeback')`.
- Responde `200` em duplicata (mesma chave) sem efeito.
- Reenvio com payload quase igual mas `date_last_updated` diferente **não** deve incrementar promoção (regra coberta por chave canônica + `nextPromoCount`).

**Testes:** casos do mapper (status→tipo, chave determinística, chave muda só com recurso/status/valor/atualização, amount ausente no chargeback).

---

## T5 — Subscribe: elegibilidade, trial e ativação remota-primeiro

**Arquivos**
- Editar `app/api/partner/plans/subscribe/route.ts`
- Criar `src/lib/partner-subscription-offer.ts`
- Criar `tests/unit/partner-subscription-offer.test.ts`

**Oferta (puro)**

```ts
export function buildPreapprovalOffer(input: {
  eligible: boolean;            // !partners.launch_offer_used_at
  normalPrice: number;          // 49.99
  promoPrice: number;           // 34.99
}): { transactionAmount: number; freeTrialDays: number | null };
```

**Fluxo da rota (remote-first)**
1. Valida plano Premium ativo e ausência de assinatura vigente incompatível (índice parcial).
2. Se houver preapproval anterior → `PUT/DELETE` no MP **antes** de qualquer escrita local; falha → aborta (502), plano local inalterado.
3. Cria preapproval com `reference_id` estável + idempotência (evita duplo clique/retry → 2ª recorrência).
4. **Não** altera o plano atual enquanto `pending` (permanece Básico, ou o plano vigente se for reativação dentro da carência — ver T7).
5. Salva `partner_subscriptions` `pending` + `mp_preapproval_id` + `mp_transaction_amount`.
6. Na autorização (webhook `preapproval` → `process_mp_preapproval_webhook`, ajustado): ativa `active`, grava `partners.launch_offer_used_at`, `trial_ends_at = now + 30d`, `promo_payments_count = 0`.

**Elegibilidade já usada:** novo subscribe sem trial/promo → `transactionAmount = 49.99`, `freeTrialDays = null`.

**Testes:** elegível/inelegível → amount e trial corretos; nunca dois preapprovals vigentes.

---

## T6 — Preço promocional e transição na 5ª cobrança

**Arquivos**
- Editar `src/lib/mercadopago.ts` (adicionar `updatePreapprovalPrice(preapprovalId, amount, idempotencyKey)` → `PUT /v1/preapprovals/{id}`)
- Editar `app/api/mercadopago/cron/promo-transition/route.ts` (ou reaproveitar; vira item do cron único em T11)
- Criar `tests/unit/price-transition.test.ts`

**Fluxo**
1. Após evento `approved` que faz `promoPaymentsCount` chegar a **4** → tenta `PUT` para **49.99** imediatamente.
2. Sucesso → `price_transition_pending = false`, `mp_transaction_amount = 49.99`.
3. Falha → `price_transition_pending = true`; **nenhum** valor local muda; cron repete.
4. O parceiro vê `mp_transaction_amount` (confirmado), não estimativa.
5. `authorized` e reenvios não alteram a contagem; atraso não consome parcela.

**Testes:** 4ª aprovação dispara PUT; PUT falho deixa pendente; PUT sucesso limpa; contagem não muda com reenvio; 5ª usa 49.99.

---

## T7 — Inadimplência: carência de 7 dias e downgrade remota-primeiro

**Arquivos**
- Editar `src/lib/subscription-lifecycle.ts` (ou criar) com transições puras
- Editar o handler de `preapproval paused` / pagamento `rejected` no webhook
- Criar `tests/unit/delinquency.test.ts`

**Transições**
- `rejected` de parcela ou preapproval `paused` → `grace_period` + `grace_ends_at = now + 7d` (primeira data preservada), **mantendo Premium**, notificação de pendência.
- Aprovação dentro da carência → `active`, limpa `grace_ends_at`, não renova trial/promo.
- `graceExpired` → cron: **pausa o preapproval no MP primeiro**; sucesso → downgrade local (`paused`, benefício Básico). Falha → mantém estado, alerta admin, retry.
- Depois do downgrade → reativação manual (nova assinatura, 49.99, sem oferta).
- Assinatura `paused` não pode ser contada como vigente (índice parcial da T2 já garante).

**Testes:** início único da carência; não-prorrogação; limite exato de 7 dias; reativação só dentro da carência; falha da pausa remota não altera local.

---

## T8 — Reembolso administrativo (remote-first)

**Arquivos**
- Criar `app/api/admin/payments/refund/route.ts`
- Criar `src/lib/refund-payment.ts`
- Editar `src/lib/mercadopago.ts` (`createRefund(paymentId, amount, idempotencyKey)` → `POST /v1/payments/{id}/refunds`)
- Criar `tests/unit/refund-payment.test.ts`
- Adicionar `RefundPaymentButton` em `src/components/admin/` (uso nas telas de pedido/OS — integrar no passo de UI correspondente de cada tela, sem reestruturar)

**Validação (puro, `assertRefundAmount` da T1)**
- alvo, `amount > 0` e `≤ saldo`, `reason` obrigatório (mín. 5 caracteres), `clientRefundId` (uuid) para idempotência de duplo clique.

**Fluxo**
1. Admin-only (`service_role` + checagem de papel admin existente).
2. **MP primeiro:** `POST /v1/payments/{id}/refunds` com `amount` (parcial) e chave `refund:<target>:<targetId>:<clientRefundId>`.
3. Sucesso → `record_payment_event('refunded', refund_id, actor, reason)`.
4. Falha MP → **nenhuma** escrita local (502).
5. Efeito operacional: `service_orders`/`order_items` **não iniciado** (`status='pendente'` ou equivalente) → cancela + `managed_increment_stock` uma única vez; em andamento/concluído/entregue → só financeiro.
6. `split_recovery_amount` gravado no evento (T3) — sem débito automático.
7. Reembolso de parcela de assinatura **não** altera o plano.

**Testes:** rejeita valor > saldo; MP falho não altera local; parcial/múltiplo até o limite; estoque devolvido uma vez só; duplo clique idempotente.

---

## T9 — Chargeback

**Arquivos**
- Editar `src/lib/payment-event-mapper.ts` + webhook (T4 já prevê o topic)
- Editar `src/lib/subscription-lifecycle.ts`
- Criar `tests/unit/chargeback.test.ts`

**Fluxo**
- Evento `chargeback` → `record_payment_event` (saldo) + efeito operacional por andamento (idêntico ao T8).
- Se `target_type='partner_subscription'` → **Básico + pausa do MP imediatamente** (remota-primeiro; falha mantém estado e alerta), aguardando revisão manual.
- Sem `amount` no payload → `resolveReversalAmount` (reverte saldo restante + `needsReview`).
- Notifica admin/cliente/parceiro conforme a spec (seção 7).

**Testes:** chargeback de assinatura → downgrade imediato; de OS não iniciada → cancela+estoque; amount ausente → saldo restante + flag.

---

## T10 — Cortesia com expiração

**Arquivos**
- Editar a rota de concessão de cortesia existente (admin) para aceitar `expires_at` opcional
- Lógica de expiração pura em `src/lib/billing-rules.ts` (`courtesyExpired(expiresAt, now)`) + testes

**Fluxo:** com data → cron (T11) faz retorno ao Básico no vencimento; sem data → vale até ação do admin. Não consome a oferta de lançamento.

**Testes:** vence na data; sem data nunca vence; cortesia não marca `launch_offer_used_at`.

---

## T11 — Cron único diário + `vercel.json`

**Arquivos**
- Criar `app/api/cron/billing-daily/route.ts` (protegido por `CRON_SECRET`, mesmo padrão do promo-transition)
- Editar `vercel.json` (adicionar o cron; manter o existente)

**Processa, em ordem e idempotente por item:**
1. transições promocionais pendentes (`price_transition_pending`);
2. carências vencidas (T7);
3. cortesias expiradas (T10).

Falha em um item não impede os demais. Loga resultados sem PII.

**Testes:** ordem; idempotência (rodar 2× sem efeito extra); falha isolada; ausência de `CRON_SECRET` → 401.

---

## T12 — Validação final e documentação

1. `npm run lint` → 0 erros.
2. `npx tsc --noEmit` → 0 erros.
3. `npx vitest run` → todos os testes verdes (unit, incluindo os novos).
4. `npm run build` com env fictício.
5. pgTAP: tentar `supabase test db`; se Docker indisponível → registrar pendência.
6. Atualizar `docs/HOMOLOGACAO.md` (ordem de aplicação: `homologacao_segura` → `pagamentos_regras_negocio`), `docs/HOMOLOGACAO_RESULTADOS.md` e `docs/PENDENCIAS.md`.
7. Checklist final: nenhum commit, nenhum SQL aplicado, nenhuma cobrança real, nenhum segredo no repositório.

---

## Foco de revisão (5 entradas de risco + teste dono)

1. **Reenvio de webhook quase idempotente** (mesmo recurso, `date_last_updated` diferente, `authorized` duplicado) → não pode incrementar promoção duas vezes — *T4 `payment-event-mapper` + T1 `nextPromoCount`*.
2. **Reembolso maior que o saldo pago** → deve rejeitar sem tocar MP nem banco — *T8 `refund-payment`*.
3. **Chargeback sem `amount` no payload** → reverter apenas o saldo restante, sem saldo negativo, com flag de revisão — *T9 `chargeback`*.
4. **Falha remota em operação crítica** (cancelar preapproval anterior, pausar por carência, refund) → escrita local só após sucesso do MP — *T5, T7, T8*.
5. **Dados legados** (>1 assinatura vigente, saldo local sem evento) → abortar com IDs, sem reparo silencioso — *T2 migration*.

## Fora do escopo (confirmado na spec)

Defesa documental de chargeback, reembolso solicitado pelo cliente, prorrata de upgrades, débito automático de parceiros, emissão fiscal, pagamentos reais, commit/push/deploy, aplicação de SQL no banco principal.
