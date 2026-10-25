# Design: Agendamento de pedidos + central de notificações do admin

Data: 2026-10-25
Status: aprovado pelo usuário
Escopo: `/private/pedidos`, layout do admin, Supabase (tabela + RPC + cron)

## 1. Problema

O admin cria pedidos com "Data de Início", mas não existe:

- Uma forma de esconder do dia a dia os pedidos agendados para o longo prazo (mais de 30 dias).
- Um lembrete para não esquecer um agendamento que está por chegar.
- Um lugar central para ver esses lembretes.

## 2. Regras funcionais

### 2.1 Data de agendamento

- O campo **"Data de Início"** do dialog de Novo Pedido continua existendo com todas as
  funcionalidades atuais (OS de campo do parceiro, histórico, PDF) e **passa também a
  definir o agendamento** do pedido. Nenhum campo novo é criado.
- Ganha um texto de apoio abaixo do input: define o agendamento e o filtro correspondente.
- Passa a ser **editável depois de criado o pedido** (hoje só é setável na criação).

### 2.2 Data do pedido

`dataAgendamento(pedido)` = menor `scheduled_date` entre os `order_items` do pedido que
tenham data. Pedido sem nenhuma data não tem agendamento.

### 2.3 Filtros da página de Pedidos

Novo botão de filtro **Agendamento** (ícone de calendário) ao lado de Geral / Serviços / Produtos.

| Filtro | Exibe |
| --- | --- |
| Geral / Serviços / Produtos | Pedidos de sempre, **exceto** os com `dataAgendamento > hoje + 30 dias` |
| Agendamento | **Todos** os pedidos com `dataAgendamento` — futuros, dentro de 30 dias e atrasados |

- Pedidos **sem** data de agendamento nunca são afetados pela regra.
- A busca por texto continua valendo em todos os filtros.
- O filtro de tipo (Geral/Serviços/Produtos) e o de Agendamento são mutuamente exclusivos.

### 2.4 Selo de data no cartão do pedido

Pedido com agendamento exibe selo com a data e a situação:

| Situação | Janela | Cor |
| --- | --- | --- |
| Atrasado | `data < hoje` | vermelho |
| Hoje | `data = hoje` | vermelho |
| Atenção | `hoje < data <= hoje + 7 dias` | amarelo |
| Normal | `hoje + 7 dias < data <= hoje + 30 dias` ou `> 30 dias` (só no filtro Agendamento) | verde |

### 2.5 Lembretes

Tipos (janelas mutuamente exclusivas, calculadas sobre a data do agendamento):

| `kind` | Janela | Exemplo de mensagem |
| --- | --- | --- |
| `atrasado` | data < hoje | Agendamento de *Lavar split* passou em 12/10 |
| `hoje` | data = hoje | Agendamento de *Lavar split* é hoje |
| `proxima_semana` | hoje < data <= hoje + 7 | Faltam 5 dias para o agendamento de *Lavar split* |

Cada lembrete carrega cliente, pedido e link para a página do pedido.

- Quando o tipo **escala** (`proxima_semana` → `hoje` → `atrasado`), o lembrete volta a
  ficar **não lido** e o push é re-disparado.
- Quando o item sai da janela (data reagendada, item concluído/cancelado, pedido apagado),
  o lembrete é **removido** na próxima sincronização.

## 3. Arquitetura

Escolhida a **Abordagem 2 — tabela materializada + RPC + cron**, aprovada pelo usuário.

### 3.1 `lib/agendamento.ts` — funções puras

Sem React, sem Supabase. Único lugar que conhece as regras de data. Exporta:

- `dataAgendamento(pedido): string | null`
- `estaOcultoDoGeral(dataAgendamento, hoje): boolean` — `> hoje + 30 dias`
- `kindDoLembrete(dataAgendamento, hoje): "atrasado" | "hoje" | "proxima_semana" | null`
- `situacaoDoSelo(...): "atrasado" | "hoje" | "atencao" | "normal"`

Usado tanto pela página de Pedidos quanto pelo hook de notificações.

### 3.2 Banco — `supabase/migrations/20261025000001_add_schedule_notifications.sql`

```sql
CREATE TABLE public.schedule_notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id        uuid NOT NULL,
  order_item_id   integer NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('atrasado','hoje','proxima_semana')),
  title           text NOT NULL,
  body            text NOT NULL,
  due_date        date NOT NULL,
  read_at         timestamptz,
  push_sent_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, order_item_id)
);
```

- Índices: `(user_id, read_at)`, `(due_date)`.
- `push_sent_at IS NULL` = push pendente para esse usuário.
- **RLS**: leitura/inclusão/alteração apenas para admin, pelo padrão `is_admin()` já usado
  nas migrations existentes. Os admins-leitores são **linhas por usuário** (`user_id`), então
  "lido" é individual — um admin marcar como lido não esconde do outro.
- **RPC `sync_schedule_notifications()`** (`SECURITY DEFINER`, invocável só por admin):
  1. Para cada usuário em `user_private` e cada `order_item` elegível — `scheduled_date`
     preenchido e `order_items.status NOT IN ('pronto','entregue','concluido','cancelado')`
     (statuses oficiais do CHECK da migration `20260909000000`) — calcula o `kind` pela
     mesma janela de datas, usando `hoje = (timezone('America/Sao_Paulo', now()))::date`
     como referência (igual o cliente calcula com data local).
  2. `INSERT ... ON CONFLICT (user_id, order_item_id) DO UPDATE`:
     - mesmo `kind` → só atualiza `due_date`/`title`/`body`, **preserva** `read_at` e `push_sent_at`;
     - `kind` diferente → reseta `read_at` e `push_sent_at` para `NULL` (re-notifica a escala);
     - novo registro → insere com `read_at = NULL`, `push_sent_at = NULL`.
  3. `DELETE` das linhas cujo item não é mais elegível ou cujo usuário não é mais admin.
  - Idempotente: rodar N vezes não duplica nada (`UNIQUE (user_id, order_item_id)`).
  - Retorna `{ criados, atualizados, removidos }` para log.

### 3.3 Cron — `supabase/migrations/20261025000002_schedule_reminders_cron.sql`

- `CREATE EXTENSION IF NOT EXISTS pg_cron;` e `pg_net` (habilitáveis no dashboard do Supabase
  em Database → Extensions caso a migration reclame).
- O segredo **não entra no git**: fica no Supabase Vault, gravado uma única vez por quem
  configura, com o mesmo valor do `CRON_SECRET` da Vercel:
  `SELECT vault.create_secret('<valor>', 'cron_secret');`
- `cron.schedule('sync-schedule-reminders', '0 9 * * *', ...)` — diário às 09:00 de Brasília
  (`timezone('America/Sao_Paulo', now())`) — chamando via `net.http_post` a
  `POST {NEXT_PUBLIC_SUPABASE_URL}/api/notifications/cron/schedule-reminders`, com header
  `x-cron-secret` lido de `vault.decrypted_secret('cron_secret')`.
- Se o segredo não existir no Vault, o header sai `null` → a rota responde `401` → o job
  vira no-op silencioso (nunca dispara push errado).

### 3.4 Rota — `app/api/notifications/cron/schedule-reminders/route.ts`

1. Valida `x-cron-secret` contra `process.env.CRON_SECRET` → `401` se inválido/ausente.
2. Client **service role** chama `rpc("sync_schedule_notifications")`.
3. Busca linhas com `push_sent_at IS NULL` (limite de segurança: 200 por execução).
4. Para cada uma, chama `sendPushToUsers([user_id], { title, message, url })` — reutilizando
   `src/lib/push-server.ts` já existente.
5. Marca `push_sent_at = now()` nas que foram enviadas (e também nas que não têm
   subscription, para não tentar de novo todo dia).
6. Responde `{ ok, sync, push }`. Loga com `console.log`; erro → `500` para o pg_cron registrar.

Sem `CRON_SECRET` ou sem `VAPID_*`: push vira no-op silencioso (comportamento atual do
`sendPushToUsers`), a sincronização continua funcionando.

### 3.5 Hook — `hooks/useScheduleNotifications.ts`

- `useScheduleNotifications()`: `{ naoLidas, lista, carregando, marcarComoLido(id),
  marcarTodasComoLidas() }`
- Busca `schedule_notifications` do usuário logado, ordenado por `due_date`, com
  `withTimeout` (padrão do projeto, 8s) — se falhar, volta a `[]` sem travar a UI.
- Assina realtime na tabela (filtro por `user_id`) para atualizar o badge sozinho,
  mesmo padrão do badge de `chat_sessions` no layout.
- Chama `rpc("sync_schedule_notifications")` **uma vez** ao montar (rede de segurança caso o
  cron não esteja ativo); erro aqui é engolido com log, nunca derruba a página.

### 3.6 Componente — `components/admin/NotificationsBell.tsx`

Autocontido: botão sino + contador vermelho (padrão visual do badge de chat) + `Dialog`
Radix já usado no projeto.

- Lista ordenada por urgência (atrasado → hoje → proxima_semana), cada item com ícone
  e cor da situação, cliente, pedido e data; clique no item navega para
  `/private/pedidos?pedido={id}` e marca como lido.
  A página de Pedidos passa a ler esse parâmetro no mount: expande e rola até o cartão
  correspondente.
- Botão "Marcar todas como lidas".
- Estado vazio: "Nenhum lembrete por enquanto".
- Sem dependências internas além de `lib/agendamento.ts` e do hook — some do layout sem tocar
  em mais nada.

### 3.7 Integração

- `app/private/layout.tsx`: monta `<NotificationsBell />` na área do usuário (sidebar topo),
  visível em todas as páginas do admin. Não aparece na tela de login.
- `app/private/pedidos/page.tsx`:
  - `typeFilter` passa a aceitar `"agendamento"`;
  - aplica `estaOcultoDoGeral` em Geral/Serviços/Produtos;
  - renderiza selo de data no cartão;
  - adiciona edição de data de agendamento no dialog de edição de item.

## 4. Tratamento de erros

| Falha | Comportamento |
| --- | --- |
| Supabase lento/fora no layout | `withTimeout` → sino mostra 0 e tenta de novo; página não trava |
| `CRON_SECRET` ausente | rota retorna 401, cron não faz nada, sem ruído |
| `VAPID_*` ausente | push é no-op, badge e lista seguem normais |
| Cron não habilitado no Supabase | sincronização roda ao abrir o painel; badge/lista OK, push só ao abrir |
| Data editada/apagada | próxima sync remove ou corrige o lembrete |
| RPC falha ao abrir o painel | log + UI segue com dados anteriores |

## 5. Verificação

O projeto não tem framework de teste (`package.json` só tem `dev/build/start/lint/typecheck`).

0. **Configuração única** (documentada na própria migration e no PR): habilitar `pg_cron` e
   `pg_net` no dashboard, rodar o `vault.create_secret(...)` com o mesmo valor do
   `CRON_SECRET` criado na Vercel, e confirmar que `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`
   já estão no `.env` (o push atual já depende delas).
1. `npm run typecheck` e `npm run lint` — obrigatórios antes de considerar pronto.
2. Teste manual com datas controladas, criando 5 pedidos com agendamento em
   `+40d`, `+20d`, `+7d`, `hoje`, `-3d` e conferindo:
   - filtro Geral esconde só o de `+40d`;
   - filtro Agendamento mostra todos os 5;
   - selo na cor certa em cada cartão;
   - badge do sino e itens do modal corretos;
   - push recebido uma única vez por lembrete;
   - escala (avançar a data para `hoje`) re-notifica.
3. Rodar `SELECT sync_schedule_notifications();` duas vezes seguidas no SQL do Supabase e
   conferir que a contagem de linhas não muda.
4. Bater na rota cron sem header (espera 401) e com header correto (espera 200 + contadores).
5. Conferir RLS: com um usuário não-admin, `SELECT` em `schedule_notifications` volta vazio
   e `sync_schedule_notifications()` é negado.

## 6. Fora de escopo

- Lembretes de chat, ofertas, estoque e assinaturas (já decidido: só agendamento).
- E-mail no lembrete (o usuário escolheu sino + push).
- Notificação para o cliente sobre o próprio agendamento.
- Tabela por evento histórico (o histórico de lembretes não é mantido — vale o estado atual).
