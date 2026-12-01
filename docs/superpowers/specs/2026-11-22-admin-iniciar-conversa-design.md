# Design — Admin inicia conversa com qualquer cadastrado

**Data:** 2026-11-22
**Status:** aprovado pelo usuário (opção A: clientes + parceiros, reutilizando conversa aberta)

## Objetivo

Permitir que o administrador abra uma sessão de chat **proativamente** com qualquer
pessoa cadastrada (cliente ou parceiro), sem depender de a pessoa ter iniciado a
conversa antes.

## Escopo

- Botão "Nova conversa" no painel **Conversas** do chat do admin (`/private/chat`).
- Modal único com alternância **Cliente | Parceiro**, busca por nome/telefone e
  campo de **mensagem inicial** (obrigatória).
- Envio para o chat do cliente (`chat_sessions` / `chat_messages`) ou para o chat
  do parceiro (`partner_chat_sessions` / `partner_chat_messages`).
- Nenhuma alteração no chat público (`app/api/chat/route.ts` — guardrail G3) e
  nenhuma alteração no prompt/serviço público.

## Decisões

| Tema | Decisão |
|---|---|
| Destinatários | Clientes (`profiles`) **e** parceiros (`partners`) no mesmo seletor |
| Sessão existente e **aberta** (`status != 'encerrado'`) | Reaproveitada (admin assume: `status = 'com_admin'`) |
| Sessão inexistente ou apenas encerradas | Cria nova sessão com `status = 'com_admin'` |
| Mensagem inicial | Obrigatória (1..4000 caracteres) |
| Autorização | `public.is_admin()` via RPC, avaliada no servidor |
| Escrita | `service_role` (`createAdminSupabase()`), pois o RLS não permite o admin inserir em nome do cliente/parceiro |
| Notificação ao parceiro | `partner_notifications` com `type = 'chat_admin_joined'` (tipo já liberado pela migration `20261122000002`) |
| `partner_id` | Sempre `public.partners(id)` (G1) |

## Arquitetura

### `GET /api/admin/chat/contacts?kind=cliente|parceiro&q=<texto>`

- Autentica via `createServerSupabase()` e valida `is_admin()`.
- Lê com `service_role`:
  - `cliente` → `profiles` (`id`, `full_name`, `phone`)
  - `parceiro` → `partners` (`id`, `full_name`, `phone`, `email`, `active`)
- Busca por `ilike` em nome/telefone/e-mail, limite de 50, ordenação alfabética.
- Resposta: `{ contacts: [{ id, kind, name, phone, email }] }`

### `POST /api/admin/chat/start`

Body: `{ kind: "cliente" | "parceiro", target_id: string, content: string }`

1. Valida autenticação + `is_admin()` + `content` não vazio (≤ 4000).
2. `cliente`:
   - Busca a sessão aberta mais recente do `target_id` (`chat_sessions`,
     `status <> 'encerrado'`, `updated_at desc`, limit 1).
   - Se existir: `UPDATE status='com_admin', admin_id=<admin>, updated_at=now()`.
   - Senão: `INSERT chat_sessions (user_id, status='com_admin', admin_id)`.
   - `INSERT chat_messages (session_id, sender='admin', admin_id, content)`.
3. `parceiro`:
   - Valida o `partners.id`; busca sessão aberta do parceiro
     (`partner_chat_sessions.status <> 'encerrado'`).
   - Se existir: `UPDATE status='com_admin', updated_at=now()`.
   - Senão: `INSERT partner_chat_sessions (partner_id, status='com_admin', subject)`.
   - `INSERT partner_chat_messages (session_id, sender='admin', content)`.
   - `INSERT partner_notifications (partner_id, type='chat_admin_joined', ...)`.
4. Responde `{ session_id, kind }`.

### UI (`app/private/chat/page.tsx`)

- Botão `MessageSquarePlus` "Nova conversa" no cabeçalho do painel **Conversas**.
- Modal (overlay `fixed inset-0 z-50`, painel central `max-w-lg`):
  - Alternância Cliente/Parceiro (segmento de 2 opções, visual do painel).
  - Input de busca com debounce de 300 ms.
  - Lista rolável de contatos (nome, telefone/e-mail, badge do tipo).
  - Contato selecionado + textarea da mensagem inicial + botão "Iniciar conversa".
- Após sucesso: toast, fecha o modal, recarrega a lista e **abre** a conversa nova.

## Fluxo de dados / estados

```
[Admin clica Nova conversa]
   → GET /api/admin/chat/contacts (debounce)
   → seleciona contato → digita mensagem
   → POST /api/admin/chat/start
        ├─ cliente: chat_sessions(+/-) + chat_messages
        └─ parceiro: partner_chat_sessions(+/-) + partner_chat_messages + partner_notifications
   → fetchSessions() → setSelectedSession(nova conversa) → toast
```

## Erros

| Situação | Resposta |
|---|---|
| Não autenticado | 401 |
| Não é admin | 403 |
| `content` vazio | 400 |
| Contato inexistente | 404 |
| Falha de banco | 500 (mensagem amigável no toast) |

## Testes / validação

- `npx tsc --noEmit` sem erros.
- `npx next lint --file app/private/chat/page.tsx --file app/api/admin/chat/*` sem erros.
- Manual: iniciar conversa com cliente (com e sem conversa aberta) e com parceiro;
  conferir que a mensagem chega no chat do destinatário.
