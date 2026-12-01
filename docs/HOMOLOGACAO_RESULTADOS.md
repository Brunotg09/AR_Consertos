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
  `supabase start` + `supabase test db` em ambiente local isolado.
- **Migration não aplicada** — aplicação manual sua (ver `docs/HOMOLOGACAO.md`).
- **E2E real** — requer banco de homologação separado.
- **Decisões de negócio pendentes**: reembolso/chargeback/inadimplência e
  regra de trial/transição promocional. **Continuam bloqueando o go-live.**
- Rate limit continua em memória (não distribuído) — migrar para Redis.
