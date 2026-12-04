# Resultados — Homologação segura

**Data:** 2026-11-30
**Spec:** `docs/superpowers/specs/2026-11-29-homologacao-segura-design.md`
**Plano:** `docs/superpowers/plans/2026-11-30-homologacao-segura.md`
**Migration:** `supabase/migrations/20261130043404_homologacao_segura.sql`

**Nenhum commit, push, deploy ou escrita no banco principal foi feito.**
**Nenhuma cobrança real foi criada.**

---

## 1. Verificações executadas

| Comando | Resultado |
| --- | --- |
| `npm run check:encoding` | ✅ OK (557 arquivos) |
| `npm run lint` | ✅ 0 erros (warnings pré-existentes de `<img>` e entidades) |
| `npm run typecheck` | ✅ 0 erros |
| `npm run test:unit` | ✅ **162 testes** em 13 arquivos |
| `npm run build` | ✅ sucesso, com variáveis **fictícias** (sem ler `.env`) |
| `supabase test db` (pgTAP) | ⚠️ **PENDENTE** — daemon Docker indisponível |
| E2E com navegador | ⚠️ **NÃO executado** — exigiria banco separado |

O build foi feito com `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY` de placeholder e
sem service key. Nenhuma credencial real foi lida.

## 2. O que foi entregue por tarefa

**1 — Infra de teste e helpers de webhook.** `playwright.unit.config.ts`,
scripts `test:unit`/`test:e2e`, validação `ts/v1` no manifest
`id/request-id/ts` e roteamento de tópicos. `.gitignore` deixou de ignorar
`/supabase` (as **124 migrations** passam a ser versionáveis) e passou a
ignorar `.env.production`, `.e2e-cookie`, `.next-build`.

**2 — Proteção de dados.** Policy pública de `partners` removida; view
`active_partners_directory` com 4 colunas; RPC de avaliação sem `SELECT *`;
`get_service_net_total` e `get_partner_performance` com guarda;
`service-team` com autorização **antes** da leitura (IDOR);
`mp_account_id` não sai mais do servidor (vira `mp_connected`).

**3 — 2FA e callback.** RPCs `reset_my_2fa_verification` / `set_my_2fa_enabled`;
trigger de perfil corrigida (distingue UPDATE do cliente de RPC definer);
`is_admin()` falha fechado com 2FA pendente; `is_partner()` sem
`profiles.partner_id`; redirect do callback preserva os cookies de sessão;
`verify-2fa` falha explícito sem service key.

**4 — Integridade financeira.** `FOR UPDATE` em `apply_so_payment` e
`register_so_payment`; índice único de `mp_payment_id`; guards de
INSERT/UPDATE em `order_items`, `service_orders` e `orders`; sync
OS→item convertendo inglês→português; `delete_order_with_items` recusa
pedido pago; `payment_received` incluído no CHECK de notificação;
checkout sem gravação otimista de pagamento.

**5 — Idempotência de cobrança.** Tabela `payment_intents` + RPCs; chave
estável por intenção; fallback de split com a **mesma** chave; `/pay`
falha antes de cobrar se faltar service key; erros de crédito propagados;
restante de produto calculado por `amount_paid` (parciais).

**6 — Webhook.** Assinatura correta; erro de processamento devolve 500
**sem** marcar como processado (retry); tópicos `subscription_*`;
`process_mp_*` restritas a `service_role`; cancelamento remoto antes do
local nas duas rotas; callback OAuth não diz "conectado" se falhar.

**7 — Notificações e SSRF.** `payment_received` fora da rota pública;
remetente do chat derivado da sessão + validação de participação;
logo da garantia restrito ao Storage do próprio projeto.

## 3. Desvios do plano (e por quê)

1. **`"canceled"` → mantido `"cancelled"`.** O plano pedia trocar para um L.
   A API de assinaturas do MP usa **dois L** (verificado no SDK oficial e o
   webhook do projeto trata `'cancelled'`). Trocar quebraria o cancelamento.
2. **2FA por presença, não por janela de 30 min.** Um limite de minutos
   derrubaria o administrador no meio do trabalho. Como o login limpa o
   timestamp, "preenchido" já equivale a "esta sessão passou pelo desafio".
3. **E-mail `order_confirmation` mantido.** O assunto é "Recebemos seu
   pedido" — não afirma pagamento. Só a gravação otimista era o problema.
4. **`historico` não disparava `payment_received`.** Nada a remover.
5. **`requirePartner()` não existe.** A checagem de 2FA foi colocada em
   `getPartnerId()`, o ponto único das rotas de parceiro.
6. **Sem checagem de content-type no logo.** Rejeitaria logos válidos do
   Storage; a allowlist de URL + teto de 2 MB já fecha o SSRF.
7. **`so_sync_order_item` virou `SECURITY DEFINER`.** Sem isso a guarda do
   item barraria a propagação feita pelo parceiro.
8. **`AGENTS.md` pede `node_modules/next/dist/docs/`**, que não existe nesta
   instalação (Next 14.2.35, `generate-agent-files.js` ausente). Usei como
   referência a API já praticada no repositório.

## 4. Revisão independente da migration

Uma segunda revisão, apenas por leitura, encontrou cinco problemas que os testes
de execução não pegariam sem banco. Todos foram corrigidos e depois revisados
novamente, sem novos bloqueadores:

1. **Bloqueador:** quatro guards estavam `SECURITY DEFINER`, fazendo
   `current_user` ser sempre `postgres` e anulando a proteção. Agora são
   `SECURITY INVOKER`; `so_sync_order_item` continua definer intencionalmente.
2. **Coluna errada:** `oi.item_service_order_id` era alias de RPC; corrigido
   para `oi.service_order_id`.
3. **Sync sem pagamento:** `trg_so_sync_order_item` agora também dispara em
   mudanças de `payment_status`, `amount_paid` e demais colunas sincronizadas.
4. **CHECK incompleto:** incluído `payment_overdue`; `NOT VALID` evita abortar
   por linhas legadas.
5. **pgTAP:** casts `regproc` corrigidos para `regprocedure`; `plan(47)`
   confere com as 47 asserções.

Esses cinco casos viraram testes de regressão em
`tests/unit/migration-guards.spec.ts`.

## 5. Pendências

- **pgTAP não executado** (Docker Desktop parado). Os 47 testes estão
  escritos em `supabase/tests/homologacao_segura_test.sql`; rodar com
  `supabase start` + `supabase test db` em ambiente local isolado — junto
  com `supabase/tests/pagamentos_regras_negocio_test.sql` (26 asserções).
- **Migrations não aplicadas** — aplicação manual sua (ver
  `docs/HOMOLOGACAO.md` seção 8: T2 → T3 → `preapproval_ativacao_carencia`).
- **E2E real** — requer banco de homologação separado.
- ~~Decisões de negócio pendentes: reembolso/chargeback/inadimplência e regra
  de trial/transição promocional.~~ **Implementadas em 01/12** — ver seção 6.
- Rate limit continua em memória (não distribuído) — migrar para Redis.

---

## 6. Regras de pagamento T1–T12 (01/12) — implementação concluída

Spec `2026-11-30-pagamentos-regras-negocio-design.md` + plano
`2026-11-30-pagamentos-regras-negocio.md`. **Sem commit/push e sem SQL
aplicado pelo agente.**

| T | Entrega | Arquivos principais |
| --- | --- | --- |
| T1 | Regras puras (oferta, carência, promoção, saldo/reembolso) | `src/lib/billing-rules.ts` + `tests/unit/billing-rules.spec.ts` |
| T2 | Ledger, colunas de assinatura, índices, backfill | `supabase/migrations/20261201021526_pagamentos_regras_negocio.sql` |
| T3 | RPC `record_payment_event` + pgTAP | `supabase/migrations/20261201144125_payment_event_rpc.sql` + `supabase/tests/pagamentos_regras_negocio_test.sql` |
| T4 | Webhook usa o ledger como única fonte; mapper puro (chave externa, reversão, sanitização de payload) | `src/lib/payment-event-mapper.ts`, `app/api/mercadopago/webhook/route.ts`, `src/lib/mercadopago-topics.ts` |
| T5 | Subscribe remote-first + oferta (34,99/30 dias vs 49,99) | `src/lib/partner-subscription-offer.ts`, `app/api/partner/plans/subscribe/route.ts` |
| T6 | Transição promocional na 4ª aprovação (PUT no MP → confirmação local) | `src/lib/mercadopago.ts`, `src/lib/subscription-lifecycle.ts`, hook no webhook |
| T7 | Carência de 7 dias, downgrade remota-primeiro, reativação só dentro da carência | RPCs na migration `20261201173000…`, `runGraceExpiry` |
| T8 | Reembolso admin remote-first + efeito de cancelamento/estoque + UI | `src/lib/refund-payment.ts`, `app/api/admin/payments/refund/route.ts`, `src/components/admin/RefundPaymentButton.tsx` |
| T9 | Chargeback: saldo reverso + downgrade da assinatura + efeito por alvo | `applyChargebackOnSubscription`, `src/lib/payment-effects.ts` |
| T10 | Cortesia com `expires_at` (sem data nunca vence) sem consumir a oferta | `courtesyExpired`, `runCourtesyExpiry` |
| T11 | Cron diário único (`price → carência → cortesia`), idempotente, `CRON_SECRET` | `src/lib/billing-cron.ts`, `app/api/cron/billing-daily/route.ts`, `vercel.json` |
| T12 | Validação e documentação | esta seção, `docs/HOMOLOGACAO.md` §8, `docs/PENDENCIAS.md` |

**Verificações (01/12):** encoding ✅ · lint ✅ (0 erros, só warnings
pré-existentes) · `tsc --noEmit` ✅ · **262 testes unitários** ✅ ·
`npm run build` com env fictício ✅ · pgTAP ⏸ (Docker parado).

**Foco de revisão do plano — todos cobertos por teste:** reenvio de webhook
não duplica promoção (mapper + `nextPromoCount`) · reembolso acima do saldo
rejeitado sem tocar MP/banco · chargeback sem `amount` reverte só o saldo
restante com flag · falha remota em operação crítica não escreve localmente
(cancelar preapproval, pausa por carência, refund) · T2 aborta listando IDs em
dado legado.
