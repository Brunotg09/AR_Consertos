# Admin inicia conversa — Implementation Plan

> **Status (2026-11-22):** Tarefas 1, 2 e 3 implementadas e validadas (`tsc` e `lint` limpos, rotas respondendo 401 sem autenticação). Tarefa 4 (validação manual) depende do teste do usuário no navegador.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir que o admin abra uma sessão de chat com qualquer cliente ou parceiro cadastrado e envie a primeira mensagem.

**Architecture:** Duas rotas API novas sob `app/api/admin/chat/` (`contacts` para busca, `start` para criação), ambas autenticadas no servidor via `createServerSupabase()` + RPC `is_admin()` e escrevendo com `createAdminSupabase()` (service_role). A UI é um modal em `app/private/chat/page.tsx`, que reaproveita a conversa aberta quando existir.

**Tech Stack:** Next.js (App Router), TypeScript, Supabase (PostgREST + RPC `is_admin`), TailwindCSS, `sonner` (toast), `lucide-react`.

**Spec:** `docs/superpowers/specs/2026-11-22-admin-iniciar-conversa-design.md`

## Global Constraints

- `partner_id` sempre referencia `public.partners(id)` (G1).
- Admin validado por `public.is_admin()` (função, nunca coluna) (G2).
- `app/api/chat/route.ts` é intocável (G3) — nada de alterar o chat público.
- SQL do usuário usa apenas `--` e `/* */` (nunca `#`).
- Escritas usam `service_role`; a decisão de autorização é sempre no servidor.
- Mensagem inicial: 1..4000 caracteres, obrigatória.
- Conversa aberta (`status <> 'encerrado'`) é reutilizada; caso contrário, cria-se nova.

## Review Focus

- Conversa já encerrada do destinatário: precisa **nova** sessão (não reabrir encerrada).
- Mensagem inicial vazia / só espaços: 400, sem gravar nada.
- Contato inexistente (`target_id` inválido): 404, sem criar sessão órfã.
- Parceiro inativo: ainda permitir (admin pode falar com qualquer cadastrado).
- Admin não autenticado ou sem `is_admin()`: 401/403 mesmo com service_role disponível.

---

### Task 1: Rota de busca de contatos

**Files:**
- Create: `app/api/admin/chat/contacts/route.ts`

**Interfaces:**
- Consumes: `createServerSupabase()` (`@/lib/supabase-server`), `createAdminSupabase()` (`@/lib/supabase-admin`).
- Produces: `GET /api/admin/chat/contacts?kind=cliente|parceiro&q=<texto>` → `{ contacts: Contact[] }`, onde `Contact = { id: string; kind: "cliente" | "parceiro"; name: string; phone: string | null; email: string | null }`.

- [ ] **Step 1: Criar a rota com guard de admin**

```ts
export async function GET(req: NextRequest) {
  // 1) createServerSupabase().auth.getUser() -> 401 se !user
  // 2) supabase.rpc("is_admin") -> 403 se !== true
  // 3) kind = searchParams.get("kind") === "parceiro" ? "parceiro" : "cliente"
  // 4) q = searchParams.get("q")?.trim() ?? ""
}
```

- [ ] **Step 2: Ler contatos com service_role**

`cliente`: `profiles` → `id, full_name, phone`, busca `ilike` em `full_name`/`phone`, `order("full_name")`, `limit(50)`.
`parceiro`: `partners` → `id, full_name, phone, email`, mesma busca, `order("full_name")`, `limit(50)`.

- [ ] **Step 3: Mapear para o contrato `Contact` e responder 200** (ou 500 com mensagem amigável).

- [ ] **Step 4: Validar** — `npx tsc --noEmit` sem erros.

---

### Task 2: Rota de início de conversa

**Files:**
- Create: `app/api/admin/chat/start/route.ts`

**Interfaces:**
- Consumes: as mesmas helpers da Task 1; RPC `is_admin`.
- Produces: `POST /api/admin/chat/start` com body `{ kind: "cliente" | "parceiro"; target_id: string; content: string }` → `200 { session_id: string; kind: "cliente" | "parceiro" }`.

- [ ] **Step 1: Guard de admin + validação do body**

`401` sem usuário; `403` sem `is_admin()`; `400` se `content` vazio ou > 4000; `400` se `kind`/`target_id` ausentes.

- [ ] **Step 2: Fluxo `cliente`**

Buscar `chat_sessions` do `target_id` com `status <> 'encerrado'`, `order("updated_at", desc)`, `limit(1)`.
Se existir → `update({ status: "com_admin", admin_id: user.id, updated_at: now })`; senão → `insert({ user_id: target_id, status: "com_admin", admin_id: user.id })`.
Depois `insert` em `chat_messages`: `{ session_id, sender: "admin", admin_id: user.id, content }`.

- [ ] **Step 3: Fluxo `parceiro`**

Validar `partners.id` (404 se não existir). Buscar `partner_chat_sessions` do parceiro com `status <> 'encerrado'`.
Se existir → `update({ status: "com_admin", updated_at: now })`; senão → `insert({ partner_id, status: "com_admin", subject: "Conversa iniciada pela administração" })`.
Depois `insert` em `partner_chat_messages`: `{ session_id, sender: "admin", content }` e `insert` em `partner_notifications`: `{ partner_id, type: "chat_admin_joined", title: "Novo atendimento", message: content, data: { session_id } }`.

- [ ] **Step 4: Responder 200 com `{ session_id, kind }`** e `catch` → 500 com mensagem amigável.

- [ ] **Step 5: Validar** — `npx tsc --noEmit` sem erros.

---

### Task 3: Modal "Nova conversa" no chat do admin

**Files:**
- Modify: `app/private/chat/page.tsx`

**Interfaces:**
- Consumes: `GET /api/admin/chat/contacts` e `POST /api/admin/chat/start` (Tasks 1 e 2).
- Produces: botão "Nova conversa" + modal; ao concluir, `fetchSessions()` e `setSelectedSession(<nova sessão>)`.

- [ ] **Step 1: Estado do modal**

`newChatOpen`, `newChatKind` (`"cliente" | "parceiro"`), `newChatQuery`, `contacts`, `contactsLoading`, `selectedContact`, `newChatContent`, `starting`.

- [ ] **Step 2: Busca com debounce de 300 ms** (efeito com `setTimeout` + cleanup) chamando `/api/admin/chat/contacts?kind=...&q=...`.

- [ ] **Step 3: Botão "Nova conversa"** (`MessageSquarePlus`) no cabeçalho do painel **Conversas**, junto do botão de atualizar.

- [ ] **Step 4: Modal** — overlay `fixed inset-0 z-50`, painel `max-w-lg`:
alternância Cliente/Parceiro; input de busca; lista rolável de contatos (nome, telefone/e-mail, badge do tipo); ao selecionar, mostrar nome escolhido + textarea "Mensagem inicial" + botão "Iniciar conversa" (desabilitado sem texto ou sem contato).

- [ ] **Step 5: Envio** — `POST /api/admin/chat/start`; em sucesso: toast, fechar modal, `await fetchSessions()`, localizar a sessão em `sessions` pelo `session_id` e `setSelectedSession(...)`; em erro: toast com a mensagem do servidor.

- [ ] **Step 6: Validar** — `npx tsc --noEmit` e `npx next lint --file app/private/chat/page.tsx --file app/api/admin/chat/contacts/route.ts --file app/api/admin/chat/start/route.ts` sem erros.

---

### Task 4: Validação manual e ajustes

**Files:**
- Modify: conforme necessário.

- [ ] **Step 1:** Reiniciar `npm run dev` e abrir `/private/chat` → botão "Nova conversa" visível no painel Conversas.
- [ ] **Step 2:** Iniciar conversa com um cliente **sem** conversa aberta → nova sessão `com_admin` + mensagem entregue.
- [ ] **Step 3:** Iniciar conversa com um cliente **com** conversa aberta → a sessão é reutilizada (aparece uma única vez na lista).
- [ ] **Step 4:** Iniciar conversa com um parceiro → sessão em `partner_chat_sessions` + notificação no painel do parceiro.
- [ ] **Step 5:** Conferir que o destinatário vê a mensagem no chat dele (cliente: `ChatWidget`; parceiro: `/parceiro/chat`).
