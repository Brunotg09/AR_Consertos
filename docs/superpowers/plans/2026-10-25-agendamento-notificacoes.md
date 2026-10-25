# Agendamento de pedidos + central de notificações — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O admin agenda um pedido, ele some do "Geral" quando falta mais de 30 dias (fica só no filtro "Agendamento"), volta sozinho quando chega, e um sino global no painel avisa 7 dias antes / no dia / quando atrasa — com push do navegador disparado por cron diário.

**Architecture:** Toda regra de data vive em funções puras (`lib/agendamento.ts`) usadas pela página e pelo hook. No banco, uma tabela `schedule_notifications` (uma linha por admin × item) é materializada por uma RPC idempotente `sync_schedule_notifications()`; um cron `pg_cron + pg_net` chama uma rota Next protegida por segredo que roda a RPC e dispara push. O sino é um componente autocontido montado no layout do admin.

**Tech Stack:** Next.js 13.5 (App Router, client components), Supabase (Postgres + RLS + pg_cron + pg_net + Vault), `web-push` (já instalado), Radix Dialog/shadcn (já instalado), `sonner` (toasts), `date-fns` + `ptBR`.

**Spec:** `docs/superpowers/specs/2026-10-25-agendamento-e-notificacoes-design.md`

## Global Constraints

- Sem framework de teste: verificação é `npm run typecheck` + `npm run lint` + o script `scripts/agendamento.check.mjs` (Node 24 roda `.ts` por type-stripping; o script é `.mjs` de propósito, fica fora do `include` do tsconfig).
- **Nenhuma dependência nova** no `package.json`.
- `supabase/migrations/` é a única fonte de schema. Não editar `supabase/sqlCompleto.sql`.
- Segredos (`CRON_SECRET`, VAPID) **nunca** em arquivo versionado.
- Idioma da UI: português do Brasil, seguindo as strings já existentes no painel.
- Visual: tema escuro atual (`bg-[#0f0f0f]`, `border-white/[0.06]`, vermelho `#E30613`, dourado `#C9A84C`).
- Status finais de `order_items` (CHECK da migration `20260909000000`): `pronto`, `entregue`, `concluido`, `cancelado`.
- `order_items.scheduled_date` é `timestamptz`; `orders.id` é `uuid`; `order_items.id` é `integer`; admin = linha em `public.user_roles` com `role='admin'` (via `public.is_admin()`).

### Decisão de fuso (vale para todo o plano)

`order_items.scheduled_date` recebe um **date-only** do form (`"2026-11-01"`), que o Postgres grava como `2026-11-01 00:00+00`. Em São Paulo (UTC-3) isso vira 31/10 — um dia antes do que o admin digitou.

Duas regras fecham isso e **devem ser aplicadas juntas**:

1. **Escrita:** toda escrita a partir de date-only passa por `dataParaISO()` de `lib/agendamento.ts`,
   que devolve literalmente `"{data}T12:00:00-03:00"` (meio-dia fixo em São Paulo — o Brasil não
   tem horário de verão desde 2019, então `-03:00` é estável). Meio-dia em SP é o mesmo dia em
   UTC e em SP, então não há ambiguidade, **independente do fuso do navegador**.
2. **Leitura:** os dois lados calculam o dia **em `America/Sao_Paulo`**, nunca no fuso local:
   - SQL: `(timezone('America/Sao_Paulo', scheduled_date))::date` e
     `hoje := (timezone('America/Sao_Paulo', now()))::date`. Nunca `CURRENT_DATE` nem `::date` puro.
   - JS: `dataSP(valor)` interno de `lib/agendamento.ts`, que faz
     `new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", ... })` e devolve
     `YYYY-MM-DD`. **Exceção:** string date-only (`^\d{4}-\d{2}-\d{2}$`) é devolvida como está —
     ela já é a data pretendida em SP. Nunca use `new Date(dateOnly).getDate()`: o ES parseia
     date-only como meia-noite UTC e, em UTC-3, isso dá o dia anterior (confirmado na máquina
     de dev: `new Date('2026-11-01')` → `Sat Oct 31 21:00`).

Razão de usar SP nos dois lados em vez do fuso local: um admin com o notebook em outro fuso
(verão europeu, por exemplo) enxergaria o mesmo dia que o banco enxerga.

Linhas antigas (gravadas como meia-noite UTC) ficam com a data um dia antes no chip — limitação conhecida, **não** migrar dado de produção.

### Decisão pós-implementação: marcador explícito `orders.is_scheduled`

A regra "toda data = agendamento" **não sobreviveu ao teste real**: o checkout já grava
`scheduled_date` em quase todo pedido (a Data de Início vem preenchida), então tudo aparecia
como agendamento — selo "Atrasado" em pedido antigo e concluído, filtro Agendamento lotado,
9 lembretes de serviço já entregue.

Regra nova (migration `20261025000003`): agendamento é **escolha do admin**, marcada em
`orders.is_scheduled` (padrão `false`). A RPC só materializa lembrete de pedido marcado **e**
não finalizado; no cliente, `agendamentoDoPedido(order)` é a única porta de entrada — devolve
`null` se `!is_scheduled` ou se o status está em `FINALIZED_STATUSES`.

Onde se marca: caixa "É um agendamento" no dialog de Novo Pedido (desligada por padrão, só
habilita com data escolhida) e caixa idêntica no dialog de Editar/Agendar (é por lá que os
pedidos já existentes são marcados). A Data de Início continua funcionando exatamente como
antes — o marcador é aditivo, nunca apaga nada.

Efeito colateral esperado: ao aplicar, todos os pedidos viram `is_scheduled = false` e a
central de notificações zera. É intencional.

### Decisão pós-implementação 2: "remover notificação" é descarte, não DELETE

Pedido do usuário: *"poder deletar as notificações pra não ficar muita coisa"*.
`schedule_notifications` é **materializada** — a sync (cron diário ou ao abrir o painel)
recria tudo o que estiver elegível, então um `DELETE` sumiria e voltaria no sync seguinte.

Solução (migration `20261025000004`): tabela `schedule_dismissals`, chave
`(user_id, order_item_id, kind)`. O descarte vale para **aquele tipo** de lembrete — se a
data mudar ou o lembrete escalar (`proxima_semana → hoje → atrasado`), o `kind` muda, a
linha descartada não casa e ele volta a aparecer (junto com push novo, porque a sync já
zera `push_sent_at`/`read_at` quando o `kind` muda). Ao remover, a linha também recebe
`read_at`/`push_sent_at = now()` para o cron não mandar o mesmo aviso para o celular.

A RPC **não** foi alterada por causa disso — é a tabela nova que absorve a decisão.

### Decisão pós-implementação 3: contexto do pedido vem do cliente, não da RPC

A notificação original dizia só *"O agendamento de VENTILADOR passou em 06/06"* — sem
cliente nem pedido, dava pra entender. Como `orders.cliente_id → clientes.nome` já está
disponível, o hook faz **uma** query extra (`orders: id, total, status, cliente:clientes(nome)`)
e o card do sino mostra `#386E · Josefa vó · R$ 600,00` + selo de status. Prefiri enriquecer
no cliente a congelar nome/valor na tabela: se o cliente for renomeado, o card acompanha.

### Decisão pós-implementação 4: filtros de status e período

Abaixo do filtro de tipo (Geral/Serviços/Produtos/Agendamento), dois selects novos:
**status** (`todos` / `abertos` / cada valor de `orders.status`) e **período** (qualquer /
hoje / 7 dias / 30 dias / este mês, pela `created_at`). Ambos valem para **todos** os tipos,
inclusive "Agendamento" — por isso são aplicados **antes** do ramo de tipo, senão o filtro de
status seria ignorado quando houvesse tipo ativo.

## Review Focus

Estas são as 5 condições que o texto da spec não exercita e que mais quebram na mão de quem usa:

1. **Fuso/horário de verão e date-only vs full ISO** — o mesmo pedido deve cair no mesmo dia no chip, no modal do sino e no push. Dono: `lib/agendamento.ts` (Task 1) + `dataParaISO` nos pontos de escrita (Task 6). Teste: `node scripts/agendamento.check.mjs` com `"2026-11-01"` e com `"2026-11-01T15:00:00.000Z"` esperando o mesmo dia local.
2. **RPC duplicando linha em corrida ou em execução dupla** — o cron pode rodar enquanto o admin abre o painel. Dono: Task 2. Teste: rodar `SELECT sync_schedule_notifications();` duas vezes e conferir que `COUNT(*)` não muda.
3. **Push repetido para 3 admins / 2 dispositivos** — dono: Task 4 (`push_sent_at`). Teste: bater na rota cron duas vezes seguidas; a segunda deve reportar `push: 0`.
4. **Segredo errado/faltando não dispara push errado** — dono: Task 4. Teste: POST sem header → 401; com header errado → 401; correto → 200.
5. **Pedido sem data ou item já finalizado gerando lembrete eterno** — dono: Task 2 (o `DELETE` da RPC). Teste: criar item com data, rodar a RPC, concluir o item, rodar de novo → a linha deve sumir.

---

### Task 1: Funções puras de agendamento

**Files:**
- Create: `lib/agendamento.ts`
- Create: `scripts/agendamento.check.mjs`

**Interfaces:**
- Consumes: nada (módulo sem dependências, sem React, sem Supabase).
- Produces (usado pelas Tasks 5 e 6):
  ```ts
  export type LembreteKind = "atrasado" | "hoje" | "proxima_semana";
  export type SituacaoSelo = "atrasado" | "hoje" | "atencao" | "normal";

  export function dataAgendamento(items: { scheduled_date: string | null }[]): string | null;
  export function diasAte(dataISO: string | null, hoje?: Date): number | null;
  export function estaOcultoDoGeral(dataISO: string | null, hoje?: Date): boolean;
  export function kindDoLembrete(dataISO: string | null, hoje?: Date): LembreteKind | null;
  export function situacaoDoSelo(dataISO: string | null, hoje?: Date): SituacaoSelo | null;
  export function dataParaISO(dataApenas: string): string;
  export function dataSP(valor: string | null): string | null;
  ```

- [ ] **Step 1: Escrever o script de verificação falhando**

Crie `scripts/agendamento.check.mjs` importando `../lib/agendamento.ts` (type-stripping nativo do Node 24) e validando **exatamente** estes casos, com `new Date(2026, 9, 25)` (25/10/2026) como `hoje` fixo em todos os testes que aceitam a data:

```js
import assert from "node:assert/strict";
const { dataAgendamento, diasAte, estaOcultoDoGeral, kindDoLembrete,
        situacaoDoSelo, dataParaISO, dataSP } = await import("../lib/agendamento.ts");

const hoje = new Date(2026, 9, 25);

// dataAgendamento: menor data entre os itens, ignorando null
assert.equal(dataAgendamento([{scheduled_date:"2026-12-01"},{scheduled_date:"2026-11-10"}]), "2026-11-10");
assert.equal(dataAgendamento([{scheduled_date:null}]), null);
assert.equal(dataAgendamento([]), null);

// diasAte: diferença em dias de calendário
assert.equal(diasAte("2026-11-01", hoje), 7);
assert.equal(diasAte("2026-10-25", hoje), 0);
assert.equal(diasAte("2026-10-20", hoje), -5);
assert.equal(diasAte(null, hoje), null);

// estaOcultoDoGeral: > 30 dias esconde do Geral; 30 exatos NÃO esconde
assert.equal(estaOcultoDoGeral("2026-12-06", hoje), true);   // 42 dias
assert.equal(estaOcultoDoGeral("2026-11-24", hoje), false);  // 30 dias
assert.equal(estaOcultoDoGeral(null, hoje), false);

// kindDoLembrete: janelas mutuamente exclusivas
assert.equal(kindDoLembrete("2026-10-20", hoje), "atrasado");
assert.equal(kindDoLembrete("2026-10-25", hoje), "hoje");
assert.equal(kindDoLembrete("2026-11-01", hoje), "proxima_semana"); // 7 dias
assert.equal(kindDoLembrete("2026-11-03", hoje), null);            // 9 dias
assert.equal(kindDoLembrete(null, hoje), null);

// situacaoDoSelo
assert.equal(situacaoDoSelo("2026-10-20", hoje), "atrasado");
assert.equal(situacaoDoSelo("2026-10-25", hoje), "hoje");
assert.equal(situacaoDoSelo("2026-11-01", hoje), "atencao");
assert.equal(situacaoDoSelo("2026-11-10", hoje), "normal");
assert.equal(situacaoDoSelo(null, hoje), null);

// dataParaISO: meio-dia fixo em São Paulo (-03:00), independente do fuso da máquina
assert.equal(dataParaISO("2026-11-01"), "2026-11-01T12:00:00-03:00");

// dataSP: dia em America/Sao_Paulo; date-only é devolvido como está
assert.equal(dataSP("2026-11-01"), "2026-11-01");
assert.equal(dataSP(dataParaISO("2026-11-01")), "2026-11-01");
assert.equal(dataSP("2026-11-01T15:00:00.000Z"), "2026-11-01");  // = meio-dia de SP

// Consistência de fuso: date-only e o ISO gerado por dataParaISO caem no mesmo dia
assert.equal(diasAte("2026-11-01", hoje), diasAte(dataParaISO("2026-11-01"), hoje));

console.log("agendamento: OK");
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `node scripts/agendamento.check.mjs`
Expected: falha com `Cannot find module` / erro de import (arquivo não existe).

- [ ] **Step 3: Implementar `lib/agendamento.ts`**

Corpo inteiro do arquivo — o script já fixa o comportamento. Decisões que o script **não** determina:

- `dataSP(valor)` é a **única** porta de entrada de data: se `valor` casa com
  `/^\d{4}-\d{2}-\d{2}$/` devolve `valor` como está; senão formata `new Intl.DateTimeFormat("en-CA",
  { timeZone: "America/Sao_Paulo", year, month: "2-digit", day: "2-digit" })` sobre
  `new Date(valor)`. `null`/string vazia → `null`. (`en-CA` é o truque: entrega `YYYY-MM-DD`.)
- `hoje?: Date` com default `new Date()`; **todas** as comparações passam por `dataSP(hoje)`,
  nunca pelos componentes locais de `Date`.
- `diasAte(valor, hoje)` = diferença inteira de dias entre as strings `YYYY-MM-DD` de `dataSP`,
  calculada como `Math.round((Date.UTC(a) - Date.UTC(b)) / 86400000)` — `Date.UTC` sobre uma
  data-only nunca sofre com horário de verão.
- `dataAgendamento` devolve a **string original** da menor data (não reformatada), comparando pelo
  timestamp bruto `new Date(a).getTime() - new Date(b).getTime()` — não por `diasAte`, que
  arredonda e empataria itens do mesmo dia.
- `dataParaISO(dataApenas)` valida `/^\d{4}-\d{2}-\d{2}$/` e lança `Error("Data inválida")` se não
  bater; devolve literalmente `` `${dataApenas}T12:00:00-03:00` `` (meio-dia fixo em SP).

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `node scripts/agendamento.check.mjs`
Expected: `agendamento: OK`

- [ ] **Step 5: Typecheck**

Run: `npm run typecheck`
Expected: saída vazia, exit 0.

- [ ] **Step 6: Commit**

```bash
git add lib/agendamento.ts scripts/agendamento.check.mjs
git commit -m "feat(agendamento): funcoes puras de data + script de verificacao"
```

---

### Task 2: Tabela + RPC `sync_schedule_notifications`

**Files:**
- Create: `supabase/migrations/20261025000001_add_schedule_notifications.sql`

**Interfaces:**
- Consumes: `public.is_admin()`, `public.user_private(id)`, `public.order_items`, `auth.uid()`.
- Produces (usado pelas Tasks 3, 4, 5):
  - Tabela `public.schedule_notifications` com colunas
    `id uuid PK`, `user_id uuid`, `order_id uuid`, `order_item_id integer`, `kind text`,
    `title text`, `body text`, `due_date date`, `read_at timestamptz`,
    `push_sent_at timestamptz`, `created_at timestamptz`, `updated_at timestamptz`,
    `UNIQUE (user_id, order_item_id)`.
  - `public.sync_schedule_notifications()` → `jsonb` `{"criados": n, "atualizados": n, "removidos": n}`.

- [ ] **Step 1: Escrever a migration**

Estrutura do arquivo (comentário de cabeçalho no mesmo estilo das migrations existentes: `-- MIGRATION:`, data, e nota "Idempotente - pode ser rodada no SQL Editor do Supabase"):

1. `CREATE TABLE IF NOT EXISTS public.schedule_notifications (...)` + constraints acima (`kind` com `CHECK (kind IN ('atrasado','hoje','proxima_semana'))`).
2. Índices: `idx_schedule_notifications_user_read ON (user_id, read_at)` e `idx_schedule_notifications_user_due ON (user_id, due_date)`.
3. `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` + `DROP POLICY IF EXISTS` + `CREATE POLICY "admin_all" ON public.schedule_notifications FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());` + `GRANT SELECT, INSERT, UPDATE, DELETE ON ... TO authenticated;`
4. A função `sync_schedule_notifications()` com:
   - `LANGUAGE plpgsql SECURITY DEFINER SET search_path = public`
   - Portão de autorização na primeira linha do `BEGIN`:
     ```sql
     IF COALESCE(auth.role(), current_user) NOT IN ('service_role','postgres')
        AND NOT public.is_admin() THEN
       RAISE EXCEPTION 'Acesso negado';
     END IF;
     ```
   - `v_hoje date := (timezone('America/Sao_Paulo', now()))::date;`
   - **Fase 1 — limpeza** (`WITH alvo AS (...); DELETE ... WHERE NOT EXISTS (...)`), contando `ROW_COUNT` em `v_removidos`. O CTE `alvo` é o conjunto exato de linhas que devem existir:
     ```sql
     SELECT u.id AS user_id, oi.id AS order_item_id
     FROM public.order_items oi
     JOIN public.user_private u ON true
     WHERE oi.scheduled_date IS NOT NULL
       AND oi.status NOT IN ('pronto','entregue','concluido','cancelado')
       AND ((timezone('America/Sao_Paulo', oi.scheduled_date))::date - v_hoje) <= 7
     ```
   - **Fase 2 — upsert** em um `FOR r IN ... LOOP` sobre o mesmo `alvo` mais `oi.order_id, oi.item_name` e `venc := (timezone('America/Sao_Paulo', oi.scheduled_date))::date`:
     - `v_dias := r.venc - v_hoje;` → `v_kind` (`< 0` atrasado, `= 0` hoje, `<= 7` proxima_semana, senão `CONTINUE`).
     - `title`/`body` fixos por tipo, com `to_char(r.venc, 'DD/MM')` e, no `proxima_semana`, `v_dias` no corpo:
       | kind | title | body |
       |---|---|---|
       | `atrasado` | `Agendamento atrasado` | `O agendamento de {item_name} passou em {DD/MM}.` |
       | `hoje` | `Agendamento é hoje` | `O agendamento de {item_name} é hoje ({DD/MM}).` |
       | `proxima_semana` | `Agendamento em breve` | `Faltam {v_dias} dias para o agendamento de {item_name} ({DD/MM}).` |
     - `INSERT ... ON CONFLICT (user_id, order_item_id) DO UPDATE SET kind, title, body, due_date, updated_at = now(), read_at/push_sent_at zerados SOMENTE SE o kind mudou (`CASE WHEN schedule_notifications.kind IS DISTINCT FROM EXCLUDED.kind THEN NULL ELSE schedule_notifications.read_at END`, idem `push_sent_at`)` — `RETURNING (xmax = 0) AS foi_inserido` para somar `v_criados` vs `v_atualizados`.
   - `RETURN jsonb_build_object('criados', v_criados, 'atualizados', v_atualizados, 'removidos', v_removidos);`
5. `GRANT EXECUTE ON FUNCTION public.sync_schedule_notifications() TO authenticated, service_role;` (não para `anon`).

- [ ] **Step 2: Verificar no banco (requer a migration aplicada)**

Aplicar a migration no SQL Editor do Supabase (ou `npx supabase db push`), e então rodar:

```sql
SELECT sync_schedule_notifications();          -- deve devolver algo
SELECT count(*) FROM schedule_notifications;   -- anota o valor
SELECT sync_schedule_notifications();          -- rodar de novo
SELECT count(*) FROM schedule_notifications;   -- DEVE SER O MESMO VALOR
```
Expected: contagem idêntica (idempotência) — é o teste da Review Focus #2.

Depois, escolher um dos itens gerados e finalizá-lo:
```sql
UPDATE order_items SET status = 'concluido' WHERE id = <id>;
SELECT sync_schedule_notifications();
SELECT * FROM schedule_notifications WHERE order_item_id = <id>;  -- 0 linhas
```
Expected: a linha some — é o teste da Review Focus #5.

- [ ] **Step 3: Verificar sintaxe local**

Run: `npx supabase db lint --local 2>&1 | Select-String -Pattern "schedule_notifications|error|Error"`
Expected: sem erro de sintaxe apontando para a função nova. (Se o `db lint` exigir um projeto local rodando, pule para o Step 3 e valide no SQL Editor.)

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261025000001_add_schedule_notifications.sql
git commit -m "feat(agendamento): tabela schedule_notifications + RPC de sincronizacao"
```

---

### Task 3: Cron diário (`pg_cron` + `pg_net` + Vault)

**Files:**
- Create: `supabase/migrations/20261025000002_schedule_reminders_cron.sql`

**Interfaces:**
- Consumes: rota da Task 4 (ainda não existente — esta migration só agenda a chamada; se a rota não existir, o job loga 404 e nada acontece).
- Produces: job `pg_cron` chamado `sync-schedule-reminders`.

- [ ] **Step 1: Escrever a migration**

Conteúdo (idempotente, cabeçalho no mesmo padrão):

1. `CREATE EXTENSION IF NOT EXISTS pg_cron;` e `CREATE EXTENSION IF NOT EXISTS pg_net;`
2. Comentário com o **setup único** que quem configura roda à mão no SQL Editor (o segredo nunca entra no git):
   ```sql
   -- SETUP ÚNICO (nao versionado - rode uma vez no SQL Editor):
   --   SELECT vault.create_secret('https://<PROJECT_REF>.supabase.co', 'cron_target_url');
   --   SELECT vault.create_secret('<mesmo valor do CRON_SECRET da Vercel>', 'cron_secret');
   -- Se <PROJECT_REF> nao estiver preenchido, use o valor de NEXT_PUBLIC_SUPABASE_URL do .env.
   ```
3. `DELETE FROM cron.job WHERE jobname = 'sync-schedule-reminders';` (garante re-execução sem duplicar o job).
4. `SELECT cron.schedule('sync-schedule-reminders', '0 12 * * *', $$ ... $$);` onde o corpo do job é um único `SELECT net.http_post(...)` com:
   - `url := vault.decrypted_secret('cron_target_url')`
   - `headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', vault.decrypted_secret('cron_secret'))`
   - `body := jsonb_build_object('source', 'pg_cron')`
   - Comentário no SQL: `-- 0 12 * * * em UTC = 09:00 em São Paulo (UTC-3)`.
5. Comportamento documentado no comentário: se o segredo não existir no Vault, o header sai `null` → a rota responde 401 → no-op.

- [ ] **Step 2: Verificar sintaxe**

Run: `npx supabase db lint --local 2>&1 | Select-String -Pattern "cron|Error"`
Expected: sem erro novo.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/20261025000002_schedule_reminders_cron.sql
git commit -m "feat(agendamento): cron diario de sincronizacao de lembretes"
```

---

### Task 4: Rota do cron (sync + push)

**Files:**
- Create: `app/api/notifications/cron/schedule-reminders/route.ts`

**Interfaces:**
- Consumes: `createAdminSupabase()` de `src/lib/supabase-admin.ts` (retorna `SupabaseClient | null`), `sendPushToUsers(userIds, {title, message, url})` de `src/lib/push-server.ts` (retorna `Promise<number>`), RPC da Task 2.
- Produces: `POST` → `200 { ok, sync, push, enviadas }` | `401 { error }` | `500 { error }`.

- [ ] **Step 1: Implementar a rota**

Decisões que fixam o comportamento (o corpo segue o padrão das rotas já em `app/api/`):

- Só `POST`; `req.headers.get("x-cron-secret")` comparado a `process.env.CRON_SECRET`. Secret ausente no env **ou** header diferente → `NextResponse.json({error:"Não autorizado"},{status:401})`. Comparação por igualdade de string (o valor não é criptográfico sensível a timing).
- `createAdminSupabase()` `null` → `500 {error:"service role não configurado"}`.
- `rpc("sync_schedule_notifications")` com erro → `500 {error}`.
- Pendentes: `.from("schedule_notifications").select("id, user_id, order_id, title, body").is("push_sent_at", null).order("due_date", { ascending: true }).limit(200)`.
- Para cada linha: `sendPushToUsers([row.user_id], { title: row.title, message: row.body, url: \`/private/pedidos?pedido=${row.order_id}\` })` e somar o retorno.
- Depois do laço: um único `UPDATE` (`.in("id", idsPendentes)`) marcando `push_sent_at = new Date().toISOString()` em **todas** as linhas processadas — inclusive as sem subscription, para não re-tentar todo dia.
- `try/catch` no roteiro inteiro → `500 {error:"Erro interno"}`; sucesso loga via `console.log` `{sync, push}`.

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: exit 0.

- [ ] **Step 3: Testar a rota em dev**

Run: `npm run dev` em background, depois:
```powershell
Invoke-WebRequest -Uri http://localhost:3000/api/notifications/cron/schedule-reminders -Method POST -Headers @{"x-cron-secret"="errado"} -SkipHttpErrorCheck | Select-Object StatusCode
Invoke-WebRequest -Uri http://localhost:3000/api/notifications/cron/schedule-reminders -Method POST -SkipHttpErrorCheck | Select-Object StatusCode
```
Expected: `401` nas duas (sem header e com header errado) — é o teste da Review Focus #4.

Com `CRON_SECRET` no `.env` e as migrations das Tasks 2/3 aplicadas, chamar **duas vezes** seguidas com o header correto:
```powershell
$h = @{"x-cron-secret"=$env:CRON_SECRET}
Invoke-WebRequest -Uri http://localhost:3000/api/notifications/cron/schedule-reminders -Method POST -Headers $h | Select-Object -Expand Content
Invoke-WebRequest -Uri http://localhost:3000/api/notifications/cron/schedule-reminders -Method POST -Headers $h | Select-Object -Expand Content
```
Expected: 1ª → `200` com `sync`/`push` > 0; 2ª → `200` com `push: 0` (Review Focus #3).

- [ ] **Step 4: Commit**

```bash
git add app/api/notifications/cron/schedule-reminders/route.ts
git commit -m "feat(agendamento): rota cron de sync + push de lembretes"
```

---

### Task 5: Hook + sino + modal no layout

**Files:**
- Create: `hooks/useScheduleNotifications.ts`
- Create: `components/admin/NotificationsBell.tsx`
- Modify: `app/private/layout.tsx` (importar e renderizar o sino na seção do usuário, acima da caixa do email)

**Interfaces:**
- Consumes: RPC da Task 2, `@/lib/supabase` (`supabase`, `withTimeout`), `@/components/ui/dialog`, `lucide-react`, `sonner`.
- Produces:
  ```ts
  // hooks/useScheduleNotifications.ts
  export interface LembreteNotificacao {
    id: string; order_id: string; order_item_id: number;
    kind: "atrasado" | "hoje" | "proxima_semana";
    title: string; body: string; due_date: string;
    read_at: string | null; created_at: string;
  }
  export function useScheduleNotifications(): {
    lista: LembreteNotificacao[];
    naoLidas: number;
    carregando: boolean;
    marcarComoLido: (id: string) => Promise<void>;
    marcarTodasComoLidas: () => Promise<void>;
  };
  // components/admin/NotificationsBell.tsx
  export default function NotificationsBell(): JSX.Element;
  ```

- [ ] **Step 1: Implementar o hook**

Comportamento fixo:

- No mount: resolve o `user_id` via `supabase.auth.getUser()`; sem sessão → estado vazio, sem chamadas.
- Chama `supabase.rpc("sync_schedule_notifications")` **uma vez**; erro engolido com `console.warn` (rede de segurança quando o cron não está ativo) e segue para a carga.
- Carga: `select("id, order_id, order_item_id, kind, title, body, due_date, read_at, created_at").eq("user_id", uid).order("due_date").order("created_at")`, embrulhada em `withTimeout(..., 8000, {data: [], error: null})` como os outros fetches do projeto; falha → `lista = []`.
- Realtime: canal `schedule-notifications-${uid}`, `postgres_changes` `event: "*"`, `table: "schedule_notifications"`, `filter: user_id=eq.${uid}` → recarrega. Remove o canal no cleanup.
- `naoLidas = lista.filter(n => !n.read_at).length`.
- `marcarComoLido`: atualiza `read_at` no banco e, se der erro, reverts optimisticamente; `marcarTodasComoLidas`: um único `update({read_at: iso}).eq("user_id", uid).is("read_at", null)`.
- Ordena a `lista` exibida por urgência: `atrasado` (0) → `hoje` (1) → `proxima_semana` (2).

- [ ] **Step 2: Implementar `NotificationsBell`**

- Botão com `Bell`, contagem (máx. exibido `9+`) em badge `bg-[#E30613]`, estilo paralelo ao badge do chat no layout.
- `Dialog` do shadcn, `DialogTitle` "Notificações", lista com item clicável:
  - cor por `kind`: `atrasado`/`hoje` → `text-[#E30613]`/`bg-[#E30613]/10`; `proxima_semana` → `text-yellow-400`/`bg-yellow-500/10`;
  - bolinha de não-lido à esquerda; `title` em destaque, `body` secundário, `due_date` formatada `dd/MM/yyyy` com `date-fns` + `ptBR`.
- Clique no item: `marcarComoLido(id)` + `router.push(\`/private/pedidos?pedido=${order_id}\`)` + fecha o dialog.
- Rodapé com "Marcar todas como lidas" (escondido quando `naoLidas === 0`).
- Vazio: "Nenhum lembrete por enquanto" com ícone `BellOff`.

- [ ] **Step 3: Montar no layout**

Em `app/private/layout.tsx`, dentro da seção `User section`, acima da caixa com o email:

```tsx
<NotificationsBell />
```

Nada mais muda no layout (não aparece no `/private/login`, que já retorna antes dessa parte).

- [ ] **Step 4: Typecheck + lint**

Run: `npm run typecheck && npm run lint`
Expected: exit 0.

- [ ] **Step 5: Verificação manual**

Rodar as migrations da Task 2 no SQL Editor, criar um item com `scheduled_date = now() - 1 day`, rodar `SELECT sync_schedule_notifications();` e conferir: sino com badge `1`, modal com um item "Agendamento atrasado", clicar → marca como lido e navega.

- [ ] **Step 6: Commit**

```bash
git add hooks/useScheduleNotifications.ts components/admin/NotificationsBell.tsx app/private/layout.tsx
git commit -m "feat(agendamento): sino de notificacoes + modal no layout do admin"
```

---

### Task 6: Filtros, selo e edição na página de Pedidos

**Files:**
- Modify: `app/private/pedidos/page.tsx`
- ~~Modify: `app/checkout/page.tsx`~~ — descartado, ver Step 5 (datetime-local, já correto)

**Interfaces:**
- Consumes: tudo de `lib/agendamento.ts` (Task 1); estado existente `typeFilter`, `orders`, `filteredOrders`, dialog `newOrderDialogOpen`.
- Produces: `typeFilter` com `"agendamento"`; leitura de `?pedido=` na montagem.

- [ ] **Step 1: Filtro "Agendamento"**

- `useState<"all" | "servico" | "produto" | "agendamento">("all")`.
- Novo botão junto aos existentes, ícone `Calendar`, estilo idêntico aos vizinhos (ativo = `bg-[#E30613] text-white`).
- Em `filteredOrders`, **antes** dos filtros de tipo:
  ```ts
  const agendamento = dataAgendamento(order.items || []);
  if (typeFilter === "agendamento") {
    if (!agendamento) return false;
    return matchesSearch;            // todos com data: futuro, <=30d e atrasado
  }
  if (estaOcultoDoGeral(agendamento)) return false;  // >30 dias sai de Geral/Serviços/Produtos
  ```
  `matchesSearch` continua calculado como hoje. Pedido sem data nunca é escondido.

- [ ] **Step 2: Selo de data no cartão**

No cabeçalho do cartão, ao lado do badge de status (linha do `getStatusColor`), renderizar só quando `agendamento` não for `null`:

```tsx
{situacaoDoSelo(agendamento) && (
  <span className={/* cor por situação, mesmo padrão dos badges */}>
    <Calendar className="h-3 w-3" />
    {situacaoDoSelo(agendamento) === "atrasado" ? "Atrasado" : format(new Date(agendamento), "dd/MM")}
  </span>
)}
```

Cores: `atrasado`/`hoje` vermelho, `atencao` amarelo, `normal` verde — copiando a fórmula `bg-{cor}/20 text-{cor} border-{cor}/30` já usada em `getStatusColor`.

- [ ] **Step 3: Editar o agendamento depois de criado**

- Estados novos: `agendamentoDialogOpen`, `agendamentoData` (string date-only), `agendamentoOrderId`, `agendamentoSalvando`.
- No conteúdo expandido do pedido, uma linha "Agendamento: dd/MM/yyyy [Editar]" (ou "Sem agendamento" + botão "Agendar") que abre o dialog.
- O dialog (mesmo `Dialog` do arquivo): `Input type="date"` + Salvar →
  `supabase.from("order_items").update({ scheduled_date: dataParaISO(novaData) }).eq("order_id", id)` → toast → `fetchOrders()`.
  (Atualiza **todos** os itens do pedido — é assim que o form de criação grava hoje.)
- Limpar o campo e salvar grava `null`.

- [ ] **Step 4: Texto de apoio do campo + gravação com `dataParaISO`**

No dialog de Novo Pedido, logo abaixo do `Input type="date"` do "Data de Início", acrescentar um `<p className="text-xs text-white/40">` com o texto:
`Define o agendamento: com mais de 30 dias o pedido fica só no filtro "Agendamento".`

E na linha do insert dos itens (`scheduled_date: orderScheduledDate || null`) passa a ser
`orderScheduledDate ? dataParaISO(orderScheduledDate) : null`.

- [x] **Step 5: Normalizar o checkout — CANCELADO após checagem**

Checado em `app/checkout/page.tsx:122-127`: `scheduledDate` do checkout é **datetime-local**
(`YYYY-MM-DDTHH:mm`, do `<input type="datetime-local">`), não date-only.
`new Date("2026-11-01T14:30")` é interpretado como horário **local** pelo ES e gravado como
instante correto — já está certo, e `dataParaISO` lançaria `Error("Data inválida")` nele.
**Nenhuma alteração em `app/checkout/page.tsx`**; os 4 call sites permanecem como estão.

- [ ] **Step 6: Abrir o pedido via `?pedido=`**

No topo do componente, após os states:

```ts
useEffect(() => {
  const pedido = new URLSearchParams(window.location.search).get("pedido");
  if (pedido) setExpandedOrder(pedido);
}, []);
```

`window.location.search` de propósito — **não** use `useSearchParams()`, que exige `<Suspense>` no build do Next 13.5. Depois do `fetchOrders`, rolar até o cartão: dê `id={"pedido-" + order.id}` nos cartões e, no mesmo `useEffect` (com um atraso curto ou após `loading === false`), `document.getElementById(...)?.scrollIntoView({behavior:"smooth", block:"center"})`.

- [ ] **Step 7: Typecheck + lint + build**

Run: `npm run typecheck && npm run lint && npm run build`
Expected: exit 0 (o build garante que nada de `Suspense`/RSC quebrou).

- [ ] **Step 8: Commit**

```bash
git add app/private/pedidos/page.tsx app/checkout/page.tsx
git commit -m "feat(agendamento): filtro Agendamento, selo de data e edicao de agendamento"
```

---

### Task 7: Verificação ponta a ponta

**Files:** nenhum novo (só execução).

- [ ] **Step 1: Script de lógica**

Run: `node scripts/agendamento.check.mjs` → `agendamento: OK`

- [ ] **Step 2: Idempotência da RPC** (SQL Editor)

```sql
SELECT sync_schedule_notifications();
SELECT count(*) FROM schedule_notifications;   -- anota o valor
SELECT sync_schedule_notifications();
SELECT count(*) FROM schedule_notifications;   -- deve ser identico
```
Expected: mesma contagem nas duas medições.

- [ ] **Step 3: Item finalizado some** (SQL Editor)

Marque um dos itens com `UPDATE order_items SET status='concluido' WHERE id = <id>;`, rode a RPC de novo e confira que a linha correspondente saiu de `schedule_notifications`.

- [ ] **Step 4: Rota cron**

Sem `CRON_SECRET`/com header errado → `401`. Com `CRON_SECRET` no `.env` e header correto → `200` com `sync` > 0; segunda chamada imediata → `push: 0`.

- [ ] **Step 5: Cenário manual de 5 datas**

Criar 5 pedidos com agendamento `+40d`, `+20d`, `+7d`, `hoje`, `-3d` e conferir: filtro Geral esconde só o de `+40d`; filtro Agendamento mostra os 5; selo na cor certa; badge do sino; itens do modal; push recebido **uma** vez por lembrete.

- [ ] **Step 6: RLS**

Com usuário não-admin: `SELECT * FROM schedule_notifications;` → vazio; `SELECT sync_schedule_notifications();` → exceção `Acesso negado`.

- [ ] **Step 7: Commit final (se houver ajuste)**

```bash
git add -A && git commit -m "test(agendamento): ajustes da verificacao ponta a ponta"
```
