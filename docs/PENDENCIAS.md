# 📋 Pendências — AR Consertos

> Documento de acompanhamento do que **falta fazer** para colocar em produção,
> melhorar o SEO e implementar as regras de negócio.
> **Atualizado em:** 30/12/2026

---

## ⚡ Performance / Lighthouse (01/01) — otimizações aplicadas

Relatório PageSpeed (celular 63 / desktop 75). Plano de ação tratado:

- [x] **Fontes self-hosted via `next/font/google`** (Bebas Neue, Inter,
      Montserrat, Oswald): o `<link>` externo para fonts.googleapis.com era
      recurso **bloqueante de renderização** em todas as páginas. Agora as
      fontes saem de `/_next/static/media` (cache imutável), com
      `display: swap` e métricas embutidas (menos CLS). As variáveis
      `--font-*` saíram do `:root` do globals.css (o next/font as define no
      `<html>`; defini-las em dois lugares sobrescreve as fontes).
- [x] **Middleware fora das páginas públicas**: o matcher agora só cobre rotas
      autenticadas (`/minha-conta`, `/carrinho`, `/checkout`, `/historico`,
      `/pedido`, `/private`, `/parceiro`). Antes as públicas passavam pelo
      Edge só para um no-op — cada visita pagava uma invocação à toa (TTFB).
      `/private/login` continua funcionando (early-return no código).
- [x] **Cache de longo prazo** para assets de `public/` (vídeos, ícones, logo,
      manifest) via headers no next.config; `sw.js`/`push-sw.js`/workbox
      ficam de fora de propósito (service worker precisa revalidar para
      atualizar). Fontes woff2 entraram no CacheFirst do service worker.
- [x] **ISR confirmado em build limpo**: `/` (revalida 3600s), `/servicos`,
      `/produtos`, `/inverter`, `/contato`, `/busca` são prerenderizados;
      produção responde `x-vercel-cache: HIT`. ⚠️ Rodar `next build` com o
      `next dev` ativo no mesmo `.next` corrompe o build e faz a home cair
      para dinâmico (falso "Dynamic server usage … cookies") — use
      `NEXT_DIST_DIR` ou pare o dev antes de buildar.
- [x] `sizes` da imagem do produto corrigido (`100vw` →
      `(max-width: 1279px) 100vw, 50vw`).
- [ ] **hreflang**: N/A — site em idioma único (o próprio Lighthouse indica
      que só se aplica a sites multilíngue).
- [ ] **CSS não usado** (OPCIONAL): o globals.css (~25 KB) é compartilhado por
      todas as telas (temas sazonais, painéis, PWA); pruning agressivo arrisca
      quebrar outras páginas e o ganho de nota é mínimo.

**Verificações:** encoding ✅ · typecheck ✅ · 323 testes ✅ · build limpo ✅
(home ISR + fontes self-hosted + sem fonts.googleapis no head).

**Para validar:** faça deploy e rode o PageSpeed na URL de **produção**
(`https://ar-consertos.vercel.app`) — nunca em localhost (o modo dev compila
sob demanda e invalida as métricas).

---

## 💳 PIX + cartão em todos os fluxos (30/12) — código corrigido, SQL aguardando

Ajustes para PIX e cartão (crédito/débito) funcionarem no **carrinho/checkout**,
**histórico** e **painel admin de pedidos/itens**, mantendo os registros manuais
“por fora” sem chamada ao Mercado Pago.

**Código já corrigido e validado:** encoding ✅ · typecheck ✅ · 319 testes
unitários ✅ · build ✅.

- [x] `notification_url` só é enviada quando existe HTTPS válido (`MP_WEBHOOK_URL`
  ou URL pública da Vercel). Em `localhost` sem túnel o PIX é criado **sem**
  `notification_url` — o Mercado Pago aceita; não envia mais erro 400.
- [x] Cartão envia `payment_method_id` resolvido pelo BIN com filtro
  `credit_card`/`debit_card`; tokenização exige CPF do titular.
- [x] `detectBrand` corrige o BIN Mastercard de teste `5031...` sem confundir
  com Elo `5067...` (débito de teste).
- [x] Admin (`ServicePaymentDialog`) ganhou seleção **Crédito/Débito** no cartão,
  além de PIX e registros manuais já existentes.
- [x] Produtos continuam exigindo pagamento integral via Mercado Pago; parcial só
  por registro manual “por fora”.
- [x] **Idempotência por método de pagamento**: PIX e cartão do mesmo
      alvo+valor agora geram intenções/chaves distintas no cliente. Antes,
      trocar de PIX para cartão no MESMO valor fazia o Mercado Pago devolver
      o PIX pendente (mesmo `paymentId`, HTTP 200) em vez de criar a cobrança
      do cartão — era o "APRO não aprovava, ficou em análise" (bug real de
      30/12, reproduzido nos logs).
- [x] **Desconto no preço autoritativo**: checkout, histórico,
      `/api/mercadopago/pay` e o trigger `enforce_authoritative_order_item_price`
      passam a aplicar `products.discount_percentage` (helper
      `effectiveProductPrice`). Antes, produto com desconto era cobrado a
      mais: R$ 68 com 8% off × 2 → pedido R$ 125,12, cobrança R$ 136,00.
- [x] Pagador do MP = e-mail real do usuário logado, em TEST e em produção.
      **Descoberta empírica (erro MP 2034 "Invalid users involved", 30/12):** em
      conta REAL com credencial `TEST-`, pagador `@testuser.com` é **recusado**
      (400); e-mail normal funciona — inclusive o do próprio vendedor (validado
      com PIX de diagnóstico, depois cancelado). O `@testuser.com` só seria
      exigido numa conta de vendedor de teste ("Contas de teste", credenciais
      `APP_USR-`), o que não é o caso deste projeto.
- [x] Intenção de pagamento reutilizada apenas para o **mesmo alvo + mesmo valor
  + mesmo método** (PIX→cartão no mesmo valor gera chave nova — antes o MP
  replayava o PIX pendente na cobrança do cartão); depois de
  aprovado/registrado, a intenção é limpa no navegador.
- [x] **Checkout limpa o carrinho no ato da criação do pedido** (antes os itens
  ficavam no localStorage e se misturavam a uma compra nova, criando
  pedidos duplicados/mistos). O pedido pendente continua pagável pelo
  histórico, e a tela de "carrinho vazio" não engole mais o modal de
  pagamento pendente.
- [x] **Restore do pagamento pendente recalcula o valor** a partir de
  `products` + desconto (valor persistido em sessões antigas não é mais
  usado cru).
- [x] **Cliente pode cancelar pedido simples no histórico** (botão "Cancelar
  pedido" com confirmação em 2 passos): RPC `cancel_own_order` revalida
  dono + status pendente + sem pagamentos + sem OS; o cancelamento devolve
  o estoque via trigger. Migration `20261230000002_cancel_own_order.sql`.
- [x] Botão **X** no modal de pagamento do checkout (saída = "pagar depois";
  pedido fica pendente e pagável pelo histórico).

### 🧪 Como testar agora (modo TEST)

1. Use no `.env` local **e** nas Environment Variables da Vercel, sempre do
   **mesmo app e mesmo ambiente**:
   - `MP_ACCESS_TOKEN=TEST-...`
   - `NEXT_PUBLIC_MP_PUBLIC_KEY=TEST-...`
   - `MP_WEBHOOK_SECRET=...` (secret do webhook no modo de teste da aplicação)
   - opcional: `MP_WEBHOOK_URL=https://seu-dominio-ou-vercel/app/api/mercadopago/webhook`
2. Depois de alterar `NEXT_PUBLIC_MP_PUBLIC_KEY`, faça **redeploy** na Vercel:
   essa chave é embutida no bundle do navegador.
3. Cartões de teste do Mercado Pago (o nome decide o resultado):
   - Crédito Mastercard: `5480 8328 0103 3311` · CVV `123` · validade `11/30`
     · titular `APRO` · CPF `12345678909` → aprovado.
   - Crédito Visa: `4235 6477 2802 5682` · mesmos dados → aprovado.
   - Débito Elo: `5067 7667 8388 8311` · mesmos dados → aprovado.
   - Use `OTHE` no titular para simular recusa.
4. **PIX em modo TEST**: a criação do QR/copia-e-cola deve funcionar, mas a
   Payments API legada não permite aprovar o QR de teste pelo app do banco.
   Valide geração/cópia/QR e a persistência da intenção; para ver PIX aprovado
   e webhook creditando o saldo, faça um PIX pequeno de verdade depois de trocar para
   as chaves de produção.
5. Em localhost sem túnel HTTPS o webhook não chega ao servidor. Use a Vercel ou
   um túnel HTTPS em `MP_WEBHOOK_URL`. Cartão aprovado no MP entra por crédito
   síncrono mesmo sem webhook; PIX depende de webhook/consulta.

### ⚠️ Troca para produção

- [ ] Gerar/ativar as credenciais de produção (`APP_USR-...`) da mesma aplicação.
- [ ] Substituir `MP_ACCESS_TOKEN` e `NEXT_PUBLIC_MP_PUBLIC_KEY` no `.env` e na
  Vercel; fazer redeploy após a Public Key.
- [ ] Confirmar `MP_WEBHOOK_SECRET` do **modo produção** no painel do MP e na
  Vercel. O webhook agora **falha fechado**: sem segredo válido ele rejeita.
- [ ] Cadastrar o webhook no painel do MP (modo produção) para
  `https://ar-consertos.vercel.app/api/mercadopago/webhook`, com o tópico
  **Pagamentos**.
- [ ] Fazer um PIX/cartão pequenos em produção e conferir no painel admin se o
  saldo/`amount_paid` ficou correto.

### 🗄️ SQL novo pendente

- [ ] **Aplicar** `supabase/migrations/20261230000000_manual_payments_ledger.sql`
  depois das migrations de pagamentos T2/T3. Ela:
  - cria `order_items.remaining_amount` (coluna já referida por
    `so_sync_order_item`/`record_payment_event`, mas ausente da migration
    original);
  - faz pagamentos manuais e o crédito síncrono do MP entrarem no ledger
    `payment_events`, evitando que um webhook posterior sobrescreva um pagamento
    “por fora” registrado antes.
- [ ] **Aplicar** `supabase/migrations/20261230000001_enforce_order_item_price_discount.sql`
  — o trigger do preço autoritativo passa a aplicar `discount_percentage`
  (mesmo preço da vitrine). **Obrigatória antes de testar checkout de produto
  com desconto**: sem ela, o item nasce com o preço base e o checkout diverge
  da rota de pagamento (“Produtos devem ser pagos no valor integral”).

---

## 🔒 Homologação segura (30/11) — correções prontas, SQL aguardando aplicação

Entrega em `supabase/migrations/20261130043404_homologacao_segura.sql`
(**arquivo único, idempotente; aplicada em 30/11 — ver pendências abaixo**) +
`docs/HOMOLOGACAO.md` (roteiro) + `docs/HOMOLOGACAO_RESULTADOS.md` (relatório).

**Verificações:** encoding ✅ · lint ✅ · typecheck ✅ · **162 testes unitários** ✅ · build ✅ (env fictício).
**Não executado:** pgTAP (Docker parado) e E2E (exige banco separado).
**Git:** commit + push feitos em 30/11 (`3740a2b` docs · `e2bc514` código).

Corrigido: exposição pública de `partners`, IDOR de equipe, RPC de avaliação com
`SELECT *`, 2FA contornável por API, `profiles.partner_id` autoatribuível, cookies
do OAuth descartados, HMAC do webhook, eventos marcados como processados com erro,
cobrança dupla por chave instável, lost update em `apply_so_payment`, parciais
ignoradas no restante, sync OS→item estourando CHECK, SSRF do logo e spoofing de
notificações.

### 🐛 Bug pós-aplicação (30/11): guarda de `service_role` — novo SQL pendente

Aplicada a migration acima, dois fluxos quebraram porque usam o client
`service_role` e as novas guardas não o reconheciam:

| Sintoma | Causa | Correção |
| --- | --- | --- |
| `GET /api/partner/service-team` → **500** (`P0001: Não autorizado a ler o valor deste serviço`); equipe nunca carrega na OS | `get_service_net_total` lia só `request.jwt.claim.role`, setting que o PostgREST **não expõe** (sob `service_role` o valor era `''`) | **SQL:** `supabase/migrations/20261130222850_fix_get_service_net_total_service_role.sql` — usa `auth.role()`, mesmo padrão das guardas irmãs (`apply_so_payment`, `credit_order_item_payment`) |
| **Checkout** `POST /api/mercadopago/pay` → 500 "Não foi possível iniciar o pagamento" (confirmado por probe: `acquire_payment_intent` → `Não autenticado` sob `service_role`) | rota chamava a RPC com `service_role`; a RPC exige `auth.uid()` para gravar `user_id` | **Código (já alterado):** `app/api/mercadopago/pay/route.ts` passa a chamar `acquire_payment_intent` com o client da **sessão** (a RPC é `SECURITY DEFINER`, o INSERT ignora RLS) |

- [ ] **Aplicar** `supabase/migrations/20261130222850_fix_get_service_net_total_service_role.sql`
      (idempotente, mesma assinatura — SQL Editor ou `psql`, após a homologação).
- [ ] Smoke check: `SELECT pg_get_functiondef('public.get_service_net_total(uuid)'::regprocedure);`
      → deve conter `COALESCE(auth.role(), current_user)`; depois, abrir uma OS
      no portal do parceiro sem o toast "Não foi possível carregar a equipe".
- [ ] Smoke check de checkout: PIX/cartão em teste criando a intenção sem 500.

### 🛒 Mercado Pago + notificação (30/11) — código corrigido, novo SQL pendente

Origem: logs da Vercel em produção (`POST /api/partner/plans/subscribe` →
PGRST204 `started_at`) + auditoria de schema automatizada
(`node scripts/debug/schema-audit.mjs` — compara o código com o schema real
do PostgREST).

| Sintoma | Causa | Correção |
| --- | --- | --- |
| `POST /api/partner/plans/subscribe` → 500 `PGRST204: Could not find the 'started_at' column of 'partner_subscriptions'` (mesmo INSERT em `/plans/cancel`, nas RPCs admin e no webhook do MP) | `started_at` e `expires_at` são **referenciadas mas nunca criadas** em `partner_subscriptions` | **SQL:** `supabase/migrations/20261130230645_partner_subscriptions_started_expires.sql` (colunas + backfill + CHECK aceitando `grace_period` + guard `service_role` em `admin_cancel_partner_subscription`, chamada pelo webhook) |
| `GET /api/admin/partners/dashboard/reports` → 500 | select de `partners.cnpj`, coluna inexistente (o valor nem era usado) | código: removido do select |
| Assinatura de serviço no checkout não nascia (falha silenciosa) | insert em `subscriptions` ainda usava `partner_id`, renomeado para `assigned_partner_id` na `20261010000005`; `subError` era ignorado | código: coluna corrigida + `console.error` |
| Prompt do chat do parceiro sem a contagem de ofertas (erro engolido pelo `catch`) | `.gte("expires_at")` em `service_orders` — a coluna é `offer_expires_at` | código corrigido |
| `POST /api/notifications/push-test-admins` registrava `DEP0169 url.parse()` como erro | `web-push@3.6.7` usava `url.parse` (deprecated) | `web-push` → `^4.0.0` (usa `new URL`; smoke local sem o aviso, sem mudança de API) |

- [ ] **Aplicar** `supabase/migrations/20261130230645_partner_subscriptions_started_expires.sql`
      (idempotente — SQL Editor, junto com a correção de `service_role` acima).
- [ ] Smoke: assinar e cancelar plano Premium sem 500; webhook
      `subscription_preapproval` gravando `started_at` na primeira autorização.
- [ ] Re-rodar `node scripts/debug/schema-audit.mjs` após aplicar: as duas
      entradas de `partner_subscriptions.started_at` somem. As demais apontadas
      são **falsos positivos** de sintaxe `alias:tabela` do PostgREST
      (`partner:partners`, `plan:partner_plans`, `cliente:clientes`), todos
      verificados por probe e funcionando.

### 🔔 Push: permissão e multi-dispositivo (01/12)

- **Modal de ativação** (`NotificationPermissionModal`): só aparece logado,
  em `/historico`, `/private` e `/parceiro` (não na home), com suporte a push,
  permissão pendente e sem resposta recente (localStorage, repergunta 14 dias).
  Com permissão já concedida, faz reinscrição **silenciosa** 1x/dia.
- **Multi-dispositivo:** a tabela tinha `UNIQUE (user_id)` + upsert
  `on_conflict=user_id`, então **1 aparelho por usuário** — o celular inscrevia,
  o PC sobrescrevia e só o PC recebia (relato 01/12).
  - [ ] **Aplicar** `supabase/migrations/20261201003000_push_subscriptions_multi_device.sql`
        (troca para `UNIQUE (user_id, token)` — idempotente).
  - Código: upserts em `pushNotifications.ts`, `PushTestButton.tsx` e
    `usePushNotification.ts` passaram a `onConflict: "user_id,token"`
    (com fallback para o modo antigo enquanto o SQL não for aplicado).
  - [ ] Depois do deploy: abrir o site no celular logado (a reinscrição
        silenciosa recria a linha) e repetir o teste de push → 2 dispositivos.
- **iPhone:** Web Push só funciona com o site **adicionado à tela de início**
  (PWA) no iOS 16.4+; em aba normal do Safari não há PushManager.
- Melhoria futura: apagar subscriptions cujo endpoint expirou (erro 404/410
  no envio) para não acumular lixo por aparelho.

### 💳 Plano de regras de pagamento (T1–T12) — ✅ CONCLUÍDO em 01/12

Plano: `docs/superpowers/plans/2026-11-30-pagamentos-regras-negocio.md`.
**Sem commit/push e sem aplicação de SQL pelo agente** (a aplicação é manual).

**Verificações:** encoding ✅ · lint ✅ (0 erros) · typecheck ✅ ·
**262 testes unitários** ✅ · build ✅ (env fictício) · pgTAP ⏸ (Docker parado).

- [x] **T1** regras puras: `src/lib/billing-rules.ts` + 28 testes
      (`tests/unit/billing-rules.spec.ts`).
- [x] **T2** SQL: `supabase/migrations/20261201021526_pagamentos_regras_negocio.sql`
      (ledger `payment_events`, colunas de assinatura, índices, backfill).
- [x] **T3** RPC: `supabase/migrations/20261201144125_payment_event_rpc.sql`
      (`record_payment_event`) + pgTAP `supabase/tests/pagamentos_regras_negocio_test.sql`
      (26 asserções) — editada no T4 com guarda anti-dupla-contagem de `approved`
      por `(target, mp_payment_id)`.
- [x] **T4** webhook passa a usar o ledger como única fonte: mapper puro
      (`src/lib/payment-event-mapper.ts`), rota reescrita, tópico `chargeback`.
- [x] **T5** subscribe remote-first + oferta: `src/lib/partner-subscription-offer.ts`,
      rota de subscribe reescrita (cancela no MP antes de gravar local; conflito
      409 se já há assinatura em andamento).
- [x] **T6** transição de preço na 4ª aprovação: `src/lib/mercadopago.ts`
      (`updatePreapprovalPrice`) + `runPriceTransition` no webhook/cron.
- [x] **T7** inadimplência: carência de 7 dias sem prorrogação, downgrade
      remota-primeiro (`runGraceExpiry`), reativação só dentro da carência
      (regra também na RPC T3).
- [x] **T8** reembolso admin: `src/lib/refund-payment.ts` +
      `app/api/admin/payments/refund/route.ts` + `RefundPaymentButton` montado
      em `/private/pedidos` e na OS admin.
- [x] **T9** chargeback: downgrade da assinatura + efeito por alvo
      (`src/lib/payment-effects.ts`: cancela só se não iniciou, estoque 1×).
- [x] **T10** cortesia com `expires_at` (sem data nunca vence) sem consumir
      `launch_offer_used_at`.
- [x] **T11** cron diário único: `src/lib/billing-cron.ts` +
      `app/api/cron/billing-daily/route.ts` + `vercel.json`
      (`0 3 * * *`, `CRON_SECRET`).
- [x] **T12** validação e docs: `docs/HOMOLOGACAO.md` §8 (ordem de aplicação),
      `docs/HOMOLOGACAO_RESULTADOS.md` §6, este checklist.

- [ ] **Aplicar em homologação, NESTA ORDEM** (idempotentes; a aplicação é sua):
      1. `20261201021526_pagamentos_regras_negocio.sql` (T2 — aborta listando
         IDs se houver mais de uma assinatura vigente por parceiro);
      2. `20261201144125_payment_event_rpc.sql` (T3);
      3. `20261230000000_manual_payments_ledger.sql` (manual + MP no mesmo alvo);
      4. `20261230000001_enforce_order_item_price_discount.sql` (preço com desconto);
      5. `20261230000002_cancel_own_order.sql` (cancelamento pelo cliente);
      6. `20261201173000_preapproval_ativacao_carencia.sql` (T5/T7/T10).
      Roteiro + smoke checks: `docs/HOMOLOGACAO.md` §8.
- [ ] **pgTAP pendente de Docker:** `supabase test db` com
      `homologacao_segura_test.sql` (47 asserções) e
      `pagamentos_regras_negocio_test.sql` (26 asserções).
- [ ] Depois de aplicar: re-rodar `node scripts/debug/schema-audit.mjs`
      (as entradas novas de `partner_subscriptions` devem sumir).

### Continua bloqueando o go-live

- [x] **Aplicar a migration** de homologação (aplicada em 30/11; confirmada pela guarda `P0001` que ela criou no banco).
- [ ] **Rodar os 47 + 26 testes pgTAP** (Docker parado — única pendência da homologação).
- [x] **Reembolso / chargeback / inadimplência** — implementados em 01/12 (T7–T9); faltam aplicar os SQLs e o smoke check.
- [x] **Regra de trial e transição promocional** — implementadas em 01/12 (T5/T6); faltam aplicar os SQLs e o smoke check.
- [ ] **Aplicar as 6 migrations de pagamentos** (ordem no `docs/HOMOLOGACAO.md` §8) + smoke checks.
- [ ] **Cron na Vercel:** confirmar `CRON_SECRET` setado (o cron `/api/cron/billing-daily` retorna 401 sem ele).
- [ ] Rate limit distribuído (hoje em memória por instância).
- [ ] E2E de pagamento em banco de homologação.

---

## 🛡️ Revisão de segurança + performance (14/10) — feito tudo no código

Rodamos build + revisão completa (segurança e performance) antes do deploy. **Achamos e corrigimos 3 falhas críticas** (confirmadas no código):

### Correções de SEGURANÇA (já no código)

- **C1 — Escalação de privilégio (CRÍTICA)** — `is_admin()` tinha backdoor de e-mail que qualquer usuário podia ativar editando o próprio `email` no `user_private`. **Corrigido:** gate agora usa `is_admin()` real; migration (abaixo) remove o backdoor e garante os admins em `user_roles`.
- **C2 — Gate `/private` aberto** — checava "existe linha em `user_private`" (todo cadastro cria uma linha → todo usuário passava). **Corrigido:** `middleware.ts` e `private/login` agora chamam `rpc('is_admin')`.
- **C3 — Chat RLS aberto** — policies de admin do chat valiam pra qualquer logado. **Corrigido** (migration).
- **C4 — `order_items.payment_status` editável pelo cliente** — dava pra marcar pedido como pago sem pagar. **Corrigido:** `/pay` recalcula valor por `products.price` + exige pagamento integral + webhook valida valor; trava de UPDATE via migration.
- **C5 — RPCs de dinheiro sem autorização** — `apply_so_payment`/`register_so_payment` etc. chamáveis por qualquer um. **Corrigido:** guards nas funções (migration) + `/pay` chama via `service_role`.
- **H1 — Webhook fail-open** — sem `MP_WEBHOOK_SECRET` em produção agora retorna 503 (antes aceitava evento de qualquer um).
- **H3 — IDOR no pagamento de serviço** — `/pay` agora checa dono do pedido/parceiro/admin antes de pagar.
- **H6 — Rota morta `create-from-checkout`** (escrevia `payment_status: pago` com service_role) — **deletada**.
- Extras: chave de idempotência estável (evita cobrança dupla em duplo clique), removido vazamento de `detail` de erro, `checkIsAdmin` do client corrigido.

### Correção de PERFORMANCE/FUNCIONAL (já no código)

- **CSP quebrava pagamento e GA4 em produção** — `next.config.js` agora libera `sdk.mercadopago.com`, `api.mercadopago.com`, `googletagmanager.com` e `google-analytics.com` (antes o Mercado Pago não carregava e o GA4 não rodava no ar).
- **Banner de cookie duplicado** — `CookieConsent` + `CookieBanner` com chaves diferentes (o GA4 nunca recebia consentimento). Agora só `CookieBanner`, que grava a chave certa e dispara o evento → **GA4 funciona ao aceitar cookies**.
- **Middleware matcher** — não roda mais auth round-trip em assets estáticos (vídeos/imagens/sw.js).

> `npx tsc --noEmit` ✅ e `npm run build` ✅ após todas as correções.

### ⚠️ PENDENTE (precisa de você)

- [ ] **Rodar a migration de segurança** `supabase/migrations/20261014000001_security_hardening.sql` no SQL Editor (fecha C1/C3/C4/C5/H4 no banco). É obrigatória para as correções valerem.

### Itens de performance ainda em aberto (não bloqueiam deploy)

- Home e catálogo são client-side com fetches sem limite (LCP/SEO) — migrar pra server components.
- Vídeo de ~2 MB do `FloatingWidget` toma sozinho em várias páginas (peso no mobile).
- supabase-js completo no bundle de toda página (~85 KB gz) — dividir o bundle.

---

## 🔧 O que foi feito em 13/10 (sessão de correções)

- **Webhook Mercado Pago com validação HMAC** — `/api/mercadopago/webhook` agora verifica o `x-signature` (HMAC-SHA256, comparação de tempo constante) via `MP_WEBHOOK_SECRET`. Sem a env válida, o webhook **falha fechado** (rejeita a notificação).
- **Split de comissão via OAuth do parceiro** — `/callback` salva `access_token`/`refresh_token` em `partner_mp_tokens` (tabela nova, fechada a clientes via service_role); `/pay` usa `application_fee` + `collector_id`. Migration nova: `20261013000001_add_partner_mp_oauth_token.sql` (**ainda não aplicada**).
- **`payment_method` sincronizado** — `/pay` e webhook atualizam `orders.payment_method` e `order_items.payment_method` com o método realmente usado no modal (antes divergia da escolha do checkout).
- **Botão "Cancelar pedido e voltar ao carrinho" removido do modal** — a única saída é "Pagar depois" (pedido fica pendente). Cancelamento/apagar só pelo painel admin.
- **Código morto removido** — `app/api/notifications/email/route.ts` + `src/lib/smtp.ts` + deps `nodemailer`/`@types/nodemailer`.
- **GA4 instalado** — `src/components/GoogleAnalytics.tsx` (respeita consentimento de cookies + `anonymize_ip`). Inerte até setar `NEXT_PUBLIC_GA4_ID`.
- **Middleware `/private` fail-closed** — gate de admin agora bloqueia se a consulta a `user_private` falhar (antes era fail-open).
- `npx tsc --noEmit` e `npm run build` passando.

---

## ✅ O que já foi feito (não precisa refazer)

- [x] **Middleware blindado** — `/private` e `/parceiro` agora exigem autenticação **no servidor**, com verificação de papel (admin em `user_private`, parceiro em `partners`/`profiles.partner_id`/`user_roles`)
- [x] **Metadados server-side (SEO)** — `generateMetadata` em `/produto/[id]`, `/produto/[...slug]` e `/servico/[...slug]`; layout criado para `/produtos`
- [x] **Sitemap completo** — inclui serviços, **produtos** e `/termos-de-uso`
- [x] **robots.ts** — `/parceiro/` e `/minha-conta/` adicionados ao disallow
- [x] **Schema.org enriquecido** — `LocalBusiness` (horários, marcas, `@id`) + `FAQPage` com 5 perguntas
- [x] **Templates de e-mail organizados** — `supabase/functions/send-email/templates.ts` (confirmação de pedido, aviso ao admin, atualização de status) com os novos status do fluxo
- [x] **Deploy da função `send-email`** no Supabase
- [x] **SMTP do Supabase Auth** configurado no painel (e-mails de login/senha)

---

## 🚨 1. Produção — CHAVES E CONFIGURAÇÕES (crítico)

### 1.1 Mercado Pago (checkout, PIX/cartão e repasse de comissões NÃO funcionam sem isso)

**✅ Feito (credenciais de TESTE já no `.env` local):**
- [x] `MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_ACCESS_TOKEN` (prefixo `TEST-`, validado via `GET /users/me`) e `MP_REDIRECT_URI` preenchidos no `.env`
- [x] App MP "AR Consertos" criada (Checkout Transparente + API de Pagamentos); redirect URI e permissões configurados

**⚠️ Ainda falta (produção / runtime):**
- [ ] `NEXT_PUBLIC_MP_PUBLIC_KEY` — Public Key da app (painel → Suas integrações → credenciais). **Sem ela o cartão não tokeniza** (linha já adicionada ao `.env`, só colar o valor). Repetir no Vercel.
- [ ] **`MP_WEBHOOK_SECRET`** — secret do webhook (painel MP → Webhooks → "Webhook secret"). Já está no `.env` local; **replicar no Vercel**. Sem ele válido, o webhook **falha fechado** e rejeita a notificação.
- [ ] Trocar todas as chaves de teste por **produção** (`APP_USR-...`) no `.env` **e** nas Environment Variables do Vercel
- [ ] **Ativar a conta MP para receber pagamentos** — hoje `billing.allow=false` com código `address_pending` (conta pessoal sem endereço confirmado). **Nenhum pagamento passa até completar a ativação no painel MP**
- [ ] **Webhook do Mercado Pago** — cadastrar no painel (modo teste) apontando para `https://ar-consertos.vercel.app/api/mercadopago/webhook`, marcar **só "Pagamentos"** (a rota ignora `type !== "payment"`)
- [ ] Confirmar que a conta MP está **verificada** (credenciais de produção só aparecem depois do CPF/CNPJ confirmado; senão, usar sandbox)

**✅ Pendências do código MP — CORRIGIDAS EM 13/10:**
- [x] **Webhook com validação HMAC** — a rota `/api/mercadopago/webhook` agora verifica o `x-signature` (HMAC-SHA256 do manifest `id:[data.id];request-id:[x-request-id];ts:[ts];`) usando `MP_WEBHOOK_SECRET`, em comparação de tempo constante. **Requer `MP_WEBHOOK_SECRET` no `.env`/Vercel** (sem ela válida, falha fechado). O secret é o "Webhook secret" do painel MP (ao cadastrar o webhook).
- [x] **Split de comissão (parceiros)** — o `/callback` agora salva o `access_token`/`refresh_token` do vendedor em `partner_mp_tokens` (tabela nova, fechada p/ clientes via service_role). O `/pay` usa `application_fee` + `collector_id` (id do vendedor via OAuth) com o token da plataforma, mantendo o webhook funcional. **Requer a migration `20261013000001` + conta MP ativada + parceiro conectado via OAuth.**

### 1.2 Supabase

- [X] `SUPABASE_SERVICE_ROLE_KEY` — preencher no `.env`/Vercel (usada nas rotas de push notifications para admin/parceiros: `src/lib/push-server.ts`)
- [X] **Secrets da Edge Function `send-email`** — verificar se já foram setadas após o deploy:
      `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_SENDER_NAME`
      ⚠️ O SMTP configurado no painel de Auth do Supabase **não** vale para as Edge Functions — precisam estar nos **Secrets** (Dashboard → Edge Functions → Secrets)

> ℹ️ **Os e-mails do sistema são enviados pela Edge Function `send-email`** (chamada por `src/lib/email.ts` a partir do checkout e do painel de pedidos). Ou seja: o SMTP só precisa estar configurado **no Supabase** — não é necessário duplicar no Vercel.
>
> ~~A rota Next.js `app/api/notifications/email/route.ts` (junto com `src/lib/smtp.ts`) é código morto.~~ **Removidos em 13/10** (junto com as deps `nodemailer`/`@types/nodemailer` do `package.json`).

Teste rápido da função:
```bash
npx supabase functions invoke send-email --project-ref tyzwzjhwoldzxcybhwda --body '{"type":"order_confirmation","orderId":"UUID_DE_TESTE"}'
```

### 1.3 Domínio

- [ ] Decidir domínio de produção (hoje tudo aponta para `https://ar-consertos.vercel.app`)
- [ ] Se usar domínio próprio: atualizar em um lugar só (criar constante `NEXT_PUBLIC_SITE_URL`) — arquivos afetados: `app/layout.tsx`, `app/sitemap.ts`, `app/robots.ts`, `src/lib/seo.ts`, `supabase/functions/send-email/templates.ts`, layouts com canonical

---

## 🔍 2. SEO E VISIBILIDADE (configuração manual — não dá pra fazer no código)

- [ ] **Google Meu Negócio** — cadastrar e verificar "AR Consertos - Assistência Técnica & Eletrônica Inverter" (Itabaiana/SE). Fotos reais da oficina, horários, WhatsApp, link do site. **Pedir avaliações 5★ dos primeiros clientes** (70%+ dos clientes locais chegam pelo mapa)
- [ ] **Google Search Console** — verificar o domínio e enviar o sitemap: `https://ar-consertos.vercel.app/sitemap.xml`. Solicitar indexação inicial da home
- [x] **Google Analytics 4 (GA4)** — script instalado (`src/components/GoogleAnalytics.tsx`, montado no layout). Respeita o consentimento de cookies (só roda se o usuário aceitar) e `anonymize_ip`. **Só falta criar a propriedade GA4 e preencher `NEXT_PUBLIC_GA4_ID`** (formato `G-XXXXXXX`) no `.env` e no Vercel — sem ela o script fica inerte.
- [ ] **Completar o endereço no Schema.org** — `app/layout.tsx`, objeto `LocalBusiness`: adicionar `streetAddress` (rua), bairro e `postalCode` (CEP) reais da oficina (tem um `TODO` no código). Aumenta a chance de rich result local. **Precisa dos dados reais da oficina.**
- [ ] **Revisar o texto da FAQ** no `app/layout.tsx` (schema `FAQPage`) — 5 perguntas escritas com base nas informações do site; confirmar se está tudo correto

### Conteúdo (opcional, mas com alto impacto)

- [ ] Criar páginas/p textos com combinações locais de alta intenção:
  - "conserto de ar condicionado em Itabaiana"
  - "conserto de máquina de lavar em Itabaiana"
  - "conserto de geladeira em Itabaiana"
  - "reparo de placa inverter Sergipe"
  (garantir `<h1>` e texto com cidade + serviço em cada categoria)

---

## ⚙️ 3. REGRAS DE NEGÓCIO PENDENTES (código)

### 3.1 Novo fluxo de status dos pedidos — ⚠️ QUASE TUDO IMPLEMENTADO

Fluxo desejado (do `anotacao`):
```
pendente → orcamento_enviado → em_andamento → pronto → entregue → concluido
(cancelado em qualquer ponto)
```

**✅ Já está no código (não precisa fazer):**
- [x] **Migração dos status** — `supabase/migrations/20260909000000_simplify_order_status.sql` já aplica exatamente esse fluxo em `orders` **e** `order_items` (remove `aguardando_orcamento`/`confirmado`/`pronta` e converte os dados)
- [x] **Botões de status** no painel admin (`app/private/pedidos/page.tsx`) — todos os status já aparecem nos `Select`
- [x] **Travas no painel** (client-side): `entregue` exige serviço com `completed_at`; `concluido` exige `payment_status === 'pago'`
- [x] **Labels dos novos status** nos e-mails (`supabase/functions/send-email/templates.ts`: `orcamento_enviado`, `pronto`)

**⚠️ Ainda falta (pendente real):**

- [x] **Travas de validação no SERVIDOR** — criada a migration `supabase/migrations/20261011000001_add_order_status_validation.sql` com trigger `trg_orders_status_validation` que rejeita no banco: `entregue` sem serviço com `completed_at`, e `concluido` com serviço não pago. ✅ **Aplicada no Supabase em 13/10** (junto com as demais migrations pendentes)
- [ ] **Testar os e-mails de status** com os novos status (o deploy já foi feito; falta um teste com pedido real cobrindo `orcamento_enviado` e `pronto`)

> **✅ Migrations pendentes APLICADAS em 13/10 no SQL Editor:**
> `20261011000001_add_order_status_validation` · `20261011000002_add_partner_performance_metrics` (com correção de bug) · `20261013000001_add_partner_mp_oauth_token`
>
> Verificação no banco (13/10): `partner_mp_tokens` existe ✅ · `get_partner_performance` e `get_partner_ranking` retornam dados OK ✅ · trigger de status criado (testar com pedido real).

**ℹ️ Não confundir:** o portal `/parceiro/servicos` usa a tabela `service_orders` com workflow **diferente, em inglês** (`pending/offered/accepted/in_progress/completed/cancelado`) — é o sistema de ofertas de parceiros, não o fluxo PT dos pedidos. Não precisa mudar.

### 3.2 Reformulação do sistema de parcerias — ⚠️ MAIORIA JÁ IMPLEMENTADA

Ideia resumida (do `anotacao`): parceiros autônomos cadastrados por categorias de especialidade; admin delega serviço com % de comissão; sistema de **ofertas** (quem aceitar primeiro fica com o serviço); portal individualizado com dashboard, pedidos e faturamento; ranking e métricas (tempo médio, serviços realizados/não realizados) no painel admin.

**✅ Já está no código (não precisa fazer):**
- [x] Reformulação da tabela `partners` (categorias, foto, rating, valores) — migration `20261010000001_reformulate_partners.sql`
- [x] **Sistema de ofertas** (quem aceitar primeiro fica) — RPCs `create/accept/expire_service_offer` + página `/parceiro/ofertas` (com countdown e máscara de endereço)
- [x] **Portal individualizado** do parceiro — `/parceiro/{dashboard,ofertas,servicos,faturamento,configuracoes}`
- [x] **Ranking** no painel admin — RPC `get_partner_ranking` + `/private/parceiros/dashboard` (com 🥇🥈🥉)
- [x] Faturamento/comissões — RPC `get_partner_earnings` + página `/parceiro/faturamento`
- [x] Notificações ao parceiro (`partner_notifications`) e **avaliações** (`ratings`)
- [x] **Proteção de `/private`** — deixou de ser client-side; agora é no `middleware.ts`, para `/private` E `/parceiro`
- [x] **Assinatura fora da home** — `app/page.tsx` já não tem seção de assinatura
- [x] `assigned_partner_id` em `subscriptions` (parceiro fixo, não o "do serviço anterior") — migration `20261010000005`

**⚠️ Ainda falta (pendente real):**

- [x] **Tempo médio de serviço por parceiro** — migration `20261011000002_add_partner_performance_metrics.sql` estende `get_partner_ranking` (coluna `avg_duration_hours`) e cria `get_partner_performance`. Exibido no ranking do admin (⏱ Xh) e como card no portal do parceiro. ✅ **Aplicada + CORRIGIDA e testada em 13/10** (bug de coluna ambígua resolvido; ambas as RPCs agora retornam dados OK)
- [x] **Métrica de "serviços aceitos e não realizados" (abandonados)** — mesmas RPCs calculam `open_count` (em aberto) e `overdue_count` (aceitos há 7+ dias, parados). Exibido como badge no ranking admin e card "Parados" no portal. ✅ **Aplicada e testada em 13/10**
- [x] **Assinaturas visíveis ao cliente** — novo componente `src/components/MySubscriptions.tsx` montado na `/minha-conta`, listando as assinaturas ativas com valor, periodicidade, vencimento e **contagem regressiva da renovação** (destaque âmbar ≤7 dias, vermelho se vencida)

**ℹ️ Sobre o plano detalhado:** `~/.local/share/opencode/plans/PLANO_IMPLEMENTACAO_PARCERIAS_DETALHADO.md` foi o roteiro — grande parte dele **já foi executada** (migrations `20261010*`). Use-o como referência, mas **não** o siga cegamente: muitos itens dele já estão no código. O que sobrou são os 3 pontos acima.

### 3.3 Pagamento de PRODUTO no checkout via Mercado Pago — ✅ IMPLEMENTADO (falta testar)

Cobrança automática no checkout. **Regra de negócio:**
- **PIX / cartão** → cobrados **agora** (modal com QR PIX ou formulário de cartão tokenizado via SDK do MP)
- **Dinheiro** → só registra o pedido (paga na entrega), sem cobrança online
- **Serviços** → continuam "pagar depois" (só marcados com o método, pagam no `/historico`)
- Cliente que **abandona** o PIX/cartão → pedido fica `pendente`, **estoque reservado**, paga depois pelo `/historico`; admin pode cancelar p/ liberar estoque

**✅ Já está no código:**
- [x] `app/api/mercadopago/pay/route.ts` — agora aceita `orderId` (produto) além de `serviceOrderId` (serviço); valida valor total dos produtos, cria pagamento com `external_reference=orderId` e `metadata.order_id` (sem split — produto é da empresa)
- [x] `app/api/mercadopago/webhook/route.ts` — detecta produto por `metadata.order_id` e marca `orders.payment_status='pago'` + `mp_payment_id` (idempotente, só se ainda não pago)
- [x] `src/components/checkout/ProductPaymentModal.tsx` — modal PIX (QR + polling do status) e cartão (tokenização via SDK MP `createCardToken`; dados do cartão **não passam pelo servidor**), com "Pagar depois"
- [x] `app/checkout/page.tsx` — abre o modal quando há produto + (pix|cartao); senão finaliza direto (`finalizeCheckout`)
- [x] Migração `20261012000001_add_orders_payment_tracking.sql` — coluna `orders.mp_payment_id` + índice
- [x] `npx tsc --noEmit` e `npm run build` passando

**⚠️ Ainda falta:**
- [X] **Aplicar a migration** `20261012000001_add_orders_payment_tracking` no Supabase (`npx supabase db push` ou SQL Editor) — coluna `orders.mp_payment_id` usada pelo webhook
- [X] **Aplicar a migration** `20261012000002_fix_stock_release_on_cancel` — ✅ **aplicada e testada no banco em 12/10** (ver 3.4)
- [X] **Aplicar a migration** `20261012000003_fix_is_admin_search_path` — ✅ **aplicada e testada no banco em 12/10** (ver 3.4)
- [X] Preencher `NEXT_PUBLIC_MP_PUBLIC_KEY` (ver 1.1)
- [ ] **Ativar a conta MP** para receber (ver 1.1) e testar ponta a ponta (PIX + cartão) com pedido real

**✅ Pendências do código MP — CORRIGIDAS EM 13/10:**
- [x] **Webhook com validação HMAC** — a rota verifica o `x-signature` (HMAC-SHA256, comparação de tempo constante) via `MP_WEBHOOK_SECRET`. **Requer setar `MP_WEBHOOK_SECRET`** (o "Webhook secret" do painel MP) no `.env`/Vercel — sem ela válida, o webhook falha fechado.
- [x] **Split de comissão (parceiros)** — o `/callback` salva `access_token`/`refresh_token` em `partner_mp_tokens` (migration nova `20261013000001`, tabela fechada via service_role); o `/pay` usa `application_fee` + `collector_id` (id do vendedor OAuth). **Requer a migration + conta ativada + parceiro conectado.**
- [x] **`payment_method` sincronizado** — `/pay` e webhook agora atualizam `orders.payment_method` e `order_items.payment_method` com o método **realmente usado** no modal (antes divergia da escolha do checkout).
- [x] **Código morto removido** — `app/api/notifications/email/route.ts` + `src/lib/smtp.ts` + deps `nodemailer`/`@types/nodemailer`.
- [ ] **Cartão usa tokenização com dados crus** (`mp.createCardToken`) — funciona e os dados não tocam o servidor, mas fica na página (obrigação PCI maior, SAQ-D). Endurecer com **Secure Fields** (iframes do MP via `mp.fields.create`) para PCI SAQ-A + restilizar os iframes pro tema escuro. **(Decisão futura — não bloqueia produção.)**

### 3.4 Estorno de estoque — duplo estorno e pedido cancelado (corrigido em 12/10)

**Sintomas reportados:**
1. Cancelar deixava um pedido **"Cancelado"** no histórico (usuário: *"não é pra criar se não teve o pagamento e ainda mais criar cancelado"*).
2. Ao cancelar, o estoque voltava **maior do que o valor original** (usuário: *"colocando a mais do que tinha"*).

**Causas raiz confirmadas (verificadas direto no banco):**

| # | Bug | Evidência |
|---|-----|-----------|
| 1 | `ProductPaymentModal.handleCancelOrder` lia `order_items.product_id` — **coluna não existe** (o schema usa `item_id`) | `POST /rest/v1/order_items?select=product_id,quantity` → **HTTP 400** `column order_items.product_id does not exist`. Resultado: `release_stock` **nunca rodava** e o toast mentia com "estoque liberado". |
| 2 | `app/private/pedidos/page.tsx` → `handleDeleteOrder` chamava `managed_increment_stock` **E** apagava o pedido; o `ON DELETE CASCADE` em `order_items` dispara o trigger que estorna **outra vez** | Estoque subia **2× a quantidade** por pedido apagado → líquido acima do original |
| 3 | O trigger `estornar_estoque_cancelamento` era **SECURITY INVOKER**, e a RLS de `products` (UPDATE) é **admin-only** (`USING (is_admin())`) | Cliente comum: `UPDATE products` era filtrado em silêncio → **estoque nunca voltava**. Só funcionava para admin. |
| 4 | O trigger só observava `payment_status`, mas o painel cancela via `order_items.status` | Cancelar um **item** pelo painel não devolvia estoque |
| 5 | Em `DELETE` o estorno era **incondicional** | Item já cancelado + apagar pedido = estorno **em dobro** |
| 6 | `delete_order_with_items` quebrava: roda com `SET search_path = ''` e chama `is_admin()`, que referenciava `user_roles`/`user_private` **sem schema** | RPC em pedido existente → **HTTP 404** `relation "user_roles" does not exist` (em id inexistente dava "Pedido não encontrado", por isso o bug passava despercebido) |

**Princípio adotado:** o trigger é a **única** fonte de estorno. Nenhum fluxo de cancelar/deletar deve chamar `release_stock`/`managed_increment_stock` junto — os dois juntos estornam em duplicidade.

**Correções já feitas no código (compilam e constroem):**

- [x] `src/components/checkout/ProductPaymentModal.tsx` → `handleCancelOrder` agora **apaga o pedido** (que ainda não foi pago) em vez de marcar `status='cancelado'`. O CASCADE dispara o trigger, que estorna **uma única vez**. Sem pedido "Cancelado" no `/historico` (resolve o item 1). Inclui trava: não apaga pedido com `payment_status` em `pago`/`pago_parcial`.
- [x] `app/private/pedidos/page.tsx` → `handleDeleteOrder`: **removido** o `managed_increment_stock` manual (resolve o item 2 — o estoque parava de voltar em dobro).
- [x] `app/checkout/page.tsx` → caminhos de erro do checkout agora **apagam o pedido** em vez de (ou além de) chamar `release_stock`, para não deixar pedido-pisca que estorna de novo depois (itens 2/5).
- [x] `supabase/migrations/20261012000002_fix_stock_release_on_cancel.sql` — **reescrita**: trigger agora é `SECURITY DEFINER` (resolve o item 3), observa `status` **ou** `payment_status` (item 4) e em `DELETE` só estorna se o item ainda não estava cancelado (item 5).
- [x] `supabase/migrations/20261012000003_fix_is_admin_search_path.sql` — **nova**: qualifica `public.user_roles`/`public.user_private` em `is_admin()` (resolve o item 6). Risco zero: no caminho normal o `search_path` já inclui `public`.

**✅ Migrations `20261012000002` e `20261012000003` — APLICADAS e testadas no banco em 12/10** (trigger idempotente + `is_admin()` qualificado; testes de estoque confirmados abaixo). **Não reaplicar.**

**Teste de aceite (usar pedido NOVO a cada tentativa):**
1. Anotar o `stock` atual de um produto.
2. Comprar 1 unidade via PIX → estoque deve diminuir em 1.
3. Clicar em **"Cancelar pedido e voltar ao carrinho"** → o pedido **some** do `/historico` e o estoque volta **exatamente** ao valor do passo 1 (nem mais, nem menos).
4. Repetir a compra e, desta vez, apagar o pedido em `/private/pedidos` → estoque deve voltar ao original (uma vez só).
5. No painel, cancelar só um **item** de produto → estoque deve devolver a quantidade dele.

**Restrição conhecida:** se o carrinho misturar produto + serviço/assinatura, apagar o pedido remove os `order_items`, mas `service_orders`/`subscriptions` criados antes do modal não têm vínculo com o pedido e **não** são removidos. Caso de borda (o modal de produto só abre quando há produto), registrar se virar problema real.

**Decisão registrada (12/10 — decidido pelo dono):** cancelar o **pedido** pelo Select de status do painel mexe **só** em `orders.status` e **não devolve estoque**; o estoque só volta quando o pedido é **apagado**. Cancelar **item por item** devolve na hora. Comportamento mantido de propósito — não corrigir sem novo pedido.

**Testado no banco (12/10), sem duplicar estoque:**
- Cancelar **item** (status→cancelado) → estoque 10→13 (qty 3) ✅
- Depois apagar o **pedido** → estoque segue **13**, não 16 ✅ (idempotência do trigger)
- Cancelar **pedido** → estoque segue 10; apagar depois → 13 (estorna 1x) ✅

---

## 🔐 4. SEGURANÇA / BOAS PRÁTICAS (recomendado)

- [x] **Middleware fail-closed para `/private`** — o gate de admin em `middleware.ts` agora **bloqueia** se a consulta a `user_private` falhar (antes era fail-open: um erro de RLS/liberação liberava a rota). A política RLS de `user_private` é `auth.uid() = id OR is_admin()`, então o dono sempre lê a própria linha — um erro aqui é problema real, não RLS legítima. Gate `/parceiro` já era fail-closed.
- [x] **Revisar políticas de RLS** (`partners`, `user_roles`, `user_private`, `orders`) — ✅ **revisado em 13/10 via migrations, está correto**: dono lê a própria linha (`auth.uid()`) e anônimo não passa (todas as policies são `TO authenticated`). Único ponto de atenção: `partners` tem `public_read_active_partners` — qualquer pessoa vê campos dos parceiros **ativos** (proposital, mostra quem executa o serviço); se algum campo sensível surgir, restringir ali.
- [x] **`npm run build` final** — rodando e passando (13/10). Falta o **teste manual** dos fluxos principais (cadastro → pedido → pagamento → status → e-mail) com pedido real.
- [x] **`MP_WEBHOOK_SECRET`** — adicionado ao `.env` local; **replicar no Vercel** (sem ele válido o webhook falha fechado).

---

## 🚀 Ordem sugerida

1. **Chaves do Mercado Pago + Secrets SMTP + Service Role** (sem isso nada funciona)
2. **Teste ponta a ponta** em produção (pedido real pequeno via PIX)
3. **Google Meu Negócio + Search Console + sitemap** (visibilidade imediata)
4. **GA4** (métricas)
5. **Fluxo de status** (migração + travas)
6. **Reformulação de parcerias** (projeto maior, seguir o plano detalhado)
