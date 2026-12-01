# Painel do Parceiro Avançado - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transformar o painel do parceiro em plataforma completa com planos/limites, fichário, clientes isolados, faturamento com metas/economia, chat IA+admin, ações administrativas e relatórios avançados.

**Architecture:** Implementação em 4 fases sequenciais: (1) Banco de dados e migrações (tabelas de planos, assinaturas, fichas, clientes, metas, chat, triggers de limite), (2) Backend - RPCs, API routes, webhook Mercado Pago preapproval, correção bugs ofertas, (3) Frontend - páginas do parceiro (fichário, clientes, planos, faturamento expandido, chat, notificações) e admin (atribuição de plano, gerenciar serviços), (4) Testes integrados e validação.

**Tech Stack:** Next.js 13.5 (App Router), Supabase (PostgreSQL, RLS, RPC, Realtime), Mercado Pago Preapproval API, Gemini AI (@google/generative-ai), Tailwind CSS, Radix UI, React Hook Form, Zod, Sonner, date-fns, recharts, jsPDF.

**Spec:** `docs/superpowers/specs/2026-11-21-painel-parceiro-avancado-design.md`

---

## Status de Implementação

> Última atualização: **2026-11-22**. Marque os checkbox conforme avança.

| Task | Escopo | Status |
|------|--------|--------|
| **Task 0** | Correções regressivas (chat público + chat do parceiro) | ✅ **Concluído** — chat público intacto, chat do parceiro com IA + admin |
| Task 1 | Migrations: planos, assinaturas, fichas, clientes, metas, IA, chat, garantia | ✅ **Migrations no disco** (`20261121000001..008` + `20261122000000..007`) — falta confirmar aplicação no Supabase |
| Task 2 | Campos em `partners`, tipos de notificação, triggers de limite | 🟡 **Parcial** — tipos ✅, `check_ficha_limit` ✅; **em disk**: `validate_afiliados_limit` ✅, `block_photos_without_plan` ✅; **decisão**: usar `partner_subscriptions` como fonte única (não criar `current_plan_id` em `partners`) |
| Task 3 | Correção das RPCs de ofertas (bug do contador) | 🟡 **Em disk** (`20261122000006`) — `get_partner_offers`, `accept_service_offer`, `expire_service_offers` |
| Task 4 | API routes Mercado Pago (preapproval + webhook) | ✅ **Concluído** — webhook (preapproval + payment), preapproval creation, promo→preço cheio (5º pagamento), cron de transição, update-amount |
| Task 5 | RPCs admin (atribuir plano, cancelar, reativar) | 🟡 **Em disk** (`20261122000007`) — `admin_set_partner_plan`, `admin_cancel_partner_subscription`, `admin_reactivate_partner_subscription` |
| Task 6 | API routes parceiro (fichas, clientes, metas, planos, garantia) | ✅ **Concluído** — fichas CRUD + converter em OS, clientes CRUD, metas, planos catálogo + assinar/cancelar, garantia template + PDF |
| Task 7 | API routes admin (plano, relatório, gerenciar serviços) | ✅ **Concluído** — atribuir plano, cancelar, relatório consolidado, devolver/cancelar OS |
| Task 8 | Frontend parceiro (fichário, clientes, planos, faturamento) | ✅ **Concluído** — `/parceiro/fichario` (lista, nova, detalhe/editar/converter/garantia), `/parceiro/clientes` (lista), `/parceiro/planos` (cards, assinar/cancelar), `/parceiro/faturamento` (abas Visão Geral, Metas & Economia, Detalhado, Export) |
| Task 9 | Frontend chat (IA + admin) | ✅ **Concluído** —/parceiro/chat e /private/chat unificado (clientes + parceiros) |
| Task 10 | Frontend admin (aba plano, atribuição Cortesia) | ✅ **Concluído** — `/private/parceiros/[id]` com aba "Plano" mostrando assinatura atual, cards de planos, botão "Atribuir Cortesia/VIP/Básico" |
| Task 11 | Testes integrados (Playwright) | ✅ **Concluído** — `tests/parceiro-flow.spec.ts` com fluxos: ficha→OS→garantia, assinatura MP, admin Cortesia, chat unificado, faturamento metas |

### Decisões em aberto (bloqueiam a Fase 2)

1. **Fonte única do plano** — hoje existem dois lugares possíveis: `partners.current_plan_id`
   (Task 2 do plano antigo) e `partner_subscriptions` (usada pela trigger
   `check_ficha_limit` e pela quota de IA). **Recomendação:** usar
   `partner_subscriptions` como fonte única (já tem trigger de `updated_at`, já é
   lida pela quota e não duplica estado) e **não** criar `current_plan_id` em
   `partners`.
2. **Trigger de limite por plano no banco ou na API?** — hoje `check_ficha_limit`
   está no banco (bom). Falta o equivalente de `afiliados` e de `fotos`.


### Pendências conhecidas

- ⚠️ **Migrations da Task 0 ainda não aplicadas no Supabase** — as tabelas
  `partner_chat_sessions`, `partner_chat_messages`, `partner_ai_usage` e as
  RPCs precisam de `supabase db push` antes de qualquer teste funcional.
- ⚠️ **Task 1 inteira pendente** — o plano de BASIC/PREMIUM/CORTESIA, as fichas,
  os clientes isolados, as metas e o PDF de garantia **não têm tabelas no banco**.
  O `buildPartnerContext` já está preparado para consumi-las assim que existirem.
- ⚠️ **`GET /api/partner/chat/sessions` não filtra por parceiro no cliente** —
  a filtragem é feita pela RPC (`get_partner_chat_sessions`), que aplica RLS.
- ℹ️ A versão de trabalho de `app/api/chat/route.ts` anterior à Task 0 tinha
  alterações **não commitadas** que foram perdidas na correção. O arquivo
  restaurado é o de `HEAD` (idêntico ao build de produção em `.next`).

---

## Global Constraints

- Node 18+, Next.js 13.5.1, React 18.2, TypeScript 5.2
- Supabase CLI 2.x, PostgreSQL 15+, RLS obrigatório em todas as novas tabelas
- Mercado Pago SDK via REST direto (fetch), webhook validado com `MP_WEBHOOK_SECRET`
- Gemini API key em `ARC_SYS_VISION_KEY` (env)
- Componentes UI: Radix + Tailwind, padrão visual dark `#0a0a0a` / accent `#C9A84C` / danger `#E30613`
- Nomes de arquivos em kebab-case, componentes em PascalCase, hooks em camelCase
- RPCs em `SECURITY DEFINER` com `SET search_path = public`
- Migrações numeradas `YYYYMMDDNNNNNN_descrição.sql` na pasta `supabase/migrations`
- Commits atômicos por task, mensagens `feat:`, `fix:`, `refactor:`, `test:`
- Testes: unit (Jest/RTL) para hooks/utils, integração (Playwright) para fluxos críticos

### Guardrails (conventions obrigatórias — violar quebra o sistema)

> Estas regras existem porque já houve regressões ao desviar delas. **Verificar antes de escrever qualquer migration, route ou página.**

| # | Regra | Por quê / como fazer |
|---|-------|---------------------|
| G1 | **`partner_id` SEMPRE referencia `public.partners(id)`** — nunca `profiles(id)` | Todo o schema existente usa `partner_id = partners.id`. Para achar o parceiro do usuário logado: `partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())` |
| G2 | **Admin = função `public.is_admin()`** — nunca `profiles.is_admin` | A coluna `profiles.is_admin` **NÃO EXISTE** (removida em `20260709073157`). `CREATE POLICY ... USING (profiles.is_admin)` quebra a migration |
| G3 | **`app/api/chat/route.ts` é INTOCÁVEL no contrato** | É o chat público da página *publicar*. Contrato: recebe `{ messages: [{role, content}] }` e responde `{ content }`. Consumido por `src/components/ChatWidget.tsx`. Qualquer mudança quebra o site público |
| G4 | **Chat de parceiro vive em `/api/partner/chat/*`**, nunca em `/api/chat` | Isolamento total: Tabelas, routes, prompt e rate limit próprios |
| G5 | **Fallback entre `GEMINI_MODELS` é obrigatório** | O array existe para tentar o próximo modelo se o primário falhar. Nunca fixar `GEMINI_MODELS[0]` |
| G6 | **Nunca duplicar `app/parceiro/layout.tsx` dentro de páginas** | O layout já renderiza sidebar/topbar. Páginas em `app/parceiro/**` devem retornar **apenas o conteúdo**; lógica compartilhada vai para `components/partner/*.tsx` |
| G7 | **Badge de ofertas = `offers.length`**, nunca `unreadCount` | `unreadCount` conta notificações não lidas (inclui expiradas) — é a origem do bug do contador |
| G8 | **Escalação de privilégio é cliente-independente** | `isAdmin`, role e identidade **nunca** vêm do body da request. Resolver server-side via `supabase.auth.getUser()` + `public.is_admin()` / `user_roles` |
| G9 | **Limites de plano são aplicados no servidor** | Nunca confiar no front. `partner_ai_usage` / fichas / afiliados sempre validados na route ou RPC |
| G10 | **RLS `USING` + `WITH CHECK` juntos** em toda policy de partner | Sem `WITH CHECK`, o parceiro consegue inserir linhas com `partner_id` de outro parceiro |

---

## Review Focus

| Input / Condição | Comportamento Esperado | Task Dono |
|------------------|------------------------|-----------|
| Parceiro Básico tenta criar 3ª ficha ativa | Erro "Limite de fichas ativas atingido (máximo: 2)" | Task 2 (trigger) |
| Webhook MP `subscription_preapproval` status=authorized | Ativa assinatura, define `promo_ends_at = now() + 5 months`, libera recursos Premium | Task 4 (webhook) |
| 5º pagamento MP confirmado | PUT preapproval para R$ 49,99; `promo_ends_at = now()` | Task 4 (webhook) |
| Parceiro cancela Premium no painel | PUT preapproval status=cancelled → webhook → volta para Básico, fichas excedentes read-only | Task 4 + Task 8 |
| Admin atribui Cortesia via `/private/parceiros/[id]` | `current_plan_id = cortesia`, `plan_status = active`, limites -1 (ilimitado) | Task 5 + Task 10 |
| Afiliado adicionado à ficha (Básico: 3º) | Erro "Máximo de 2 afiliados por ficha no seu plano" | Task 2 (trigger) |
| Badge ofertas no layout | Mostra `offers.length` (ofertas válidas reais), não `unreadCount` | Task 8 |
| Oferta expira | Notificação `offer_expired` chega ao parceiro (FK ok) | Task 3 |
| Chat IA: Básico 6ª msg/dia | Bloqueio "Limite diário atingido. Upgrade para Premium para IA ilimitada" | Task 6 + Task 9 |
| Faturamento: meta R$ 10.000, economia 20%, OS R$ 500 concluída | Progress bar 5%, economia projetada R$ 100 salva | Task 8 |
| Premium gera PDF garantia na OS concluída | PDF com logo, dados empresa/cliente/equipamento, validade 90d, QR code, salvo log | Task 8 |
| Básico tenta gerar garantia | Erro "Upgrade para Premium para gerar PDF de garantia" | Task 8 |
| Template garantia salvo | Preview atualiza em tempo real; campos: logo, textos, prazo, cores, termos | Task 8 |
| **Chat público (página publicar) recebe mensagem** | **`/api/chat` responde `{ content }` — contrato original intacto** | **Task 0** |
| **Parceiro abre chat e manda mensagem** | **Gemini responde de verdade (não placeholder), persistido em `partner_chat_messages`** | **Task 0 + Task 6** |
| **Parceiro clica "Falar com Admin"** | **`status='aguardando_admin'` + notificação admin + página admin lista a sessão** | **Task 0 + Task 6 + Task 9** |
| **Parceiro A tenta ler chat do parceiro B** | **RLS bloqueia (0 rows)** | **Task 0** |

---

## Task 0: Correções Regressivas (URGENTE — antes de qualquer outra task)

> **Estado real:** uma implementação parcial do chat de parceiro foi escrita fora deste plano e
> introduziu regressões. A Task 0 desfaz isso e estabelece o baseline correto.
> **Regra de ouro:** nenhuma outra task começa antes da Task 0 ser validada.

### Diagnóstico (verificado no código)

| # | Regressão | Arquivo | Gravidade |
|---|-----------|---------|-----------|
| R1 | Chat público (página publicar) quebrado — contrato `{messages}` → `{content}` trocado por `{message,sender}` → `{text}` | `app/api/chat/route.ts` | 🔴 Crítica |
| R2 | `profiles.is_admin` não existe → `CREATE POLICY` quebra a migration | RLS das tabelas de chat | 🔴 Crítica |
| R3 | `partner_id` = `profiles(id)` (padrão do schema é `partners(id)`) → policy nunca casa → chat inacessível | migration `partner_chat_sessions` | 🔴 Crítica |
| R4 | RPC com `INTO RESULT` / `RETURN RESULT` → PL/pgSQL inválido, função não compila | `20261122000001_rpc_partner_chat_functions.sql` | 🔴 Crítica |
| R5 | `/api/partner/chat` não chamava Gemini — devolvia texto placeholder | `app/api/partner/chat/route.ts` | 🟠 Alta |
| R6 | Página do parceiro nunca pedia resposta à IA — só gravava no banco | `app/parceiro/chat/page.tsx` | 🟠 Alta |
| R7 | `isAdmin` lido do **body** da request → escalonamento de privilégio | `app/api/partner/chat/route.ts` | 🟠 Alta |
| R8 | Sem tela do admin para chat de parceiro → "falar com humano" não fecha | `app/private/parceiros/**` | 🟠 Alta |
| R9 | Sem notificação ao admin ao pedir atendimento | — | 🟠 Alta |
| R10 | Limite de IA por plano não aplicado (`partner_ai_usage` inexistente) | — | 🟠 Alta |
| R11 | `<Link>` usado sem import → erro de compilação | `app/parceiro/chat/page.tsx` | 🔴 Crítica |
| R12 | Página duplicava ~250 linhas do layout | `app/parceiro/chat/page.tsx` | 🟡 Média |
| R13 | Fallback entre `GEMINI_MODELS` removido (fixado em `GEMINI_MODELS[0]`) | `app/api/chat/route.ts` | 🟡 Média |
| R14 | Badge de ofertas ainda usava `unreadCount` (bug original) | `app/parceiro/layout.tsx` | 🟡 Média |
| R15 | `GET /api/partner/chat/sessions` devolvia `sessions: []` hardcoded | — | 🟡 Média |

### Files

**Restaurar / corrigir:**
- Restore: `app/api/chat/route.ts` → **idêntico ao HEAD** (`git checkout HEAD -- app/api/chat/route.ts`)
  - Recuperação alternativa (sem git): o artefato compilado
    `.next/server/app/api/chat/route.js` contém a versão original minificada
    (prompt de 41 linhas + `BLOCKED_PATTERNS` + fallback + contrato `{content}`).
- Delete: `app/api/partner/chat/route.ts` (versão placeholder) → reescrever
- Delete: `app/parceiro/chat/page.tsx` (versão com layout duplicado) → reescrever como wrapper
- Rewrite: `supabase/migrations/20261122000000_create_partner_chat_system.sql`
- Rewrite: `supabase/migrations/20261122000001_rpc_partner_chat_functions.sql`

**Criar:**
- Create: `supabase/migrations/20261122000002_partner_ai_usage_and_chat_notifications.sql`
- Create: `src/lib/partner-chat-prompt.ts` (prompt do parceiro + contexto real do painel)
- Create: `components/partner/PartnerChat.tsx` (UI do chat do parceiro)
- Create: `components/admin/PartnerChatAdmin.tsx` (UI admin)
- Create: `app/api/partner/chat/{route,escalate,sessions,messages,read}/route.ts`
- Create: `app/private/parceiros/chat/page.tsx` (admin)

**Modificar:**
- Modify: `app/parceiro/layout.tsx` (badge ofertas → `offers.length` — G7)
- Modify: `app/private/layout.tsx` (nav "Chat Parceiros" + badge de sessões aguardando)

### Steps

- [ ] **Step 0.1: Restaurar o chat público**

```bash
git checkout HEAD -- app/api/chat/route.ts
```

Verificar:
```bash
# contrato correto: recebe {messages:[{role,content}]} e responde {content}
grep -n "messages" app/api/chat/route.ts
grep -n "content:" app/api/chat/route.ts
```

> ⚠️ Se o chat público for alterado no futuro, **preservar o contrato `{messages}` → `{content}`**.
> O consumidor é `src/components/ChatWidget.tsx` (linha ~457).

- [ ] **Step 0.2: Reescrever as tabelas do chat de parceiro (R2, R3)**

```sql
-- G1: partner_id referencia public.partners(id) — NUNCA profiles(id)
CREATE TABLE public.partner_chat_sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  status     text NOT NULL DEFAULT 'bot'
             CHECK (status IN ('bot','aguardando_admin','com_admin','encerrado')),
  subject    text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.partner_chat_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid NOT NULL REFERENCES public.partner_chat_sessions(id) ON DELETE CASCADE,
  sender          text NOT NULL CHECK (sender IN ('partner','bot','admin')),
  content         text NOT NULL,
  read_by_admin   boolean NOT NULL DEFAULT false,
  read_by_partner boolean NOT NULL DEFAULT false,
  metadata        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- G2: admin via public.is_admin() — profiles.is_admin NÃO EXISTE
CREATE POLICY "partner_own_sessions" ON public.partner_chat_sessions
  FOR ALL
  USING     (partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid()))
  WITH CHECK (partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid()));

CREATE POLICY "admin_all_partner_chat_sessions" ON public.partner_chat_sessions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
```

- [ ] **Step 0.3: Reescrever as RPCs (R4, R7)**

RPCs com `SECURITY DEFINER` + `SET search_path = public`, **identidade resolvida no servidor**:

| RPC | Retorna | Regra |
|-----|---------|-------|
| `create_partner_chat_session(p_subject)` | `uuid` | deriva `partner_id` de `partners WHERE user_id = auth.uid()` |
| `send_partner_chat_message(p_session_id, p_sender, p_content)` | `uuid` | parceiro só envia como `'partner'`; admin envia como `'admin'`/`'bot'` |
| `escalate_partner_chat_session(p_session_id)` | `boolean` | só o dono da sessão; muda status para `aguardando_admin` |
| `admin_set_partner_chat_status(p_session_id, p_status)` | `boolean` | exige `public.is_admin()` |
| `get_partner_chat_sessions()` | `TABLE` | parceiro: as suas; admin: todas |
| `get_partner_chat_messages(p_session_id)` | `TABLE` | valida posse |
| `mark_partner_chat_read(p_session_id, p_reader)` | `boolean` | valida posse |

> **Sintaxe válida** (a versão anterior usava `INTO RESULT` / `RETURN RESULT`, inválido):
> ```sql
> DECLARE v_session_id uuid;
> BEGIN
>   INSERT INTO public.partner_chat_sessions (partner_id, status)
>   VALUES (v_partner_id, 'bot')
>   RETURNING id INTO v_session_id;
>   RETURN v_session_id;
> END;
> ```

- [ ] **Step 0.4: Criar quota de IA + tipos de notificação (R10)**

```sql
CREATE TABLE public.partner_ai_usage (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id   uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  usage_date   date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
  gemini_calls integer NOT NULL DEFAULT 0,
  UNIQUE (partner_id, usage_date)
);

-- consume_partner_ai_quota(p_limit): -1 = ilimitado, 0 = bloqueado
-- get_partner_ai_usage(p_limit): leitura sem consumo
```

Expandir `partner_notifications.type` com `chat_admin_waiting`, `chat_admin_joined`, `chat_admin_closed`.

- [ ] **Step 0.5: Criar o módulo de prompt do parceiro (R5)**

`src/lib/partner-chat-prompt.ts`:
- `PARTNER_SYSTEM_PROMPT` — escopo de **parceiro** (painel), nunca diagnóstico técnico
- `buildPartnerContext(supabase, partnerId)` — plano, fichas ativas, faturamento do mês, ofertas
  (consultas **defensivas**: tabelas de plano/ficha ainda não existem → apenas omitir do contexto)
- `getPartnerAiLimit(supabase, partnerId)` — limite do plano, fallback `5` (Básico)

> O prompt do chat **público** NÃO é compartilhado. `/api/chat` e `/api/partner/chat`
> têm prompts independentes (G3, G4).

- [ ] **Step 0.6: Criar as API routes do chat de parceiro**

| Rota | Método | Responsabilidade |
|------|--------|------------------|
| `/api/partner/chat` | POST | quota → sessão → grava msg → **chama Gemini (fallback)** → grava resposta do bot |
| `/api/partner/chat/escalate` | POST | `aguardando_admin` + push para admins + notificação in-app |
| `/api/partner/chat/sessions` | GET | lista sessões do parceiro |
| `/api/partner/chat/messages` | GET | mensagens da sessão |
| `/api/partner/chat/read` | POST | marca como lido |

Regras obrigatórias em todas:
- `createServerSupabase()` + `supabase.auth.getUser()` → 401 se não autenticado
- parceiro derivado de `partners WHERE user_id = user.id` → **nunca do body**
- `isAdmin` **nunca** vem do body (G8) → `public.is_admin()` no banco
- quota consumida **antes** de chamar a IA (G9)

- [ ] **Step 0.7: Criar a UI do parceiro (R6, R11, R12)**

`components/partner/PartnerChat.tsx` + `app/parceiro/chat/page.tsx` (wrapper de 8 linhas).

UI:
- lista de sessões + badge de não lidas
- mensagens com avatar (IA / Admin / Parceiro)
- input com placeholder conforme status
- botão **"Falar com Admin"** → `POST /api/partner/chat/escalate`
- badge de uso de IA (`IA 3/5` no Básico, "Ilimitado" no Premium)
- Realtime em `partner_chat_messages`

> **G6:** a página **não** duplica `app/parceiro/layout.tsx` — o layout já renderiza sidebar/topbar.

- [ ] **Step 0.8: Criar a UI do admin (R8, R9)**

`components/admin/PartnerChatAdmin.tsx` + `app/private/parceiros/chat/page.tsx`.

- lista de sessões (aguardando primeiro) + badge de não lidas
- responder (envia como `'admin'` → RPC muda status para `com_admin` e notifica o parceiro)
- **"Devolver para IA"** (`status='bot'`) e **"Encerrar"** (`status='encerrado'`)
- nav em `app/private/layout.tsx`: `/private/parceiros/chat` + badge de
  `partner_chat_sessions WHERE status='aguardando_admin'`

- [ ] **Step 0.9: Corrigir o badge de ofertas (R14, G7)**

`app/parceiro/layout.tsx`:
```tsx
const { offers } = usePartnerOffers();
const offerCount = offers.length;   // ← NÃO usar unreadCount
```

- [ ] **Step 0.10: Validar**

```bash
npx tsc --noEmit
npx next lint --file app/api/partner/chat/route.ts --file components/partner/PartnerChat.tsx
supabase db push
```

Checklist manual:
- [ ] Chat público (página publicar) responde normalmente
- [ ] Parceiro envia mensagem → IA responde (não placeholder)
- [ ] Parceiro clica "Falar com Admin" → status muda, admin recebe notificação
- [ ] Admin responde → parceiro vê em tempo real
- [ ] Parceiro A não consegue ler o chat do parceiro B (RLS)
- [ ] Básico: 6ª mensagem do dia é bloqueada com mensagem de upgrade

- [ ] **Step 0.11: Commit**

```bash
git add app/api/chat app/api/partner components/partner components/admin/PartnerChatAdmin.tsx \
        app/parceiro/chat app/private/parceiros/chat app/private/layout.tsx app/parceiro/layout.tsx \
        src/lib/partner-chat-prompt.ts supabase/migrations/20261122*
git commit -m "fix: restaura chat público e implementa chat do parceiro (IA + admin)"
```

---

## Task 1: Migrações de Banco — Tabelas Core (Planos, Assinaturas, Fichas, Clientes, Metas, IA, Chat)

### Files
- Create: `supabase/migrations/20261121000001_partner_plans.sql`
- Create: `supabase/migrations/20261121000002_partner_subscriptions.sql`
- Create: `supabase/migrations/20261121000003_partner_fichas.sql`
- Create: `supabase/migrations/20261121000004_partner_clients.sql`
- Create: `supabase/migrations/20261121000005_partner_goals.sql`
- Create: `supabase/migrations/20261121000006_partner_ai_usage.sql`
- Create: `supabase/migrations/20261121000007_partner_chat.sql`
- Create: `supabase/migrations/20261121000008_partner_warranty.sql`

### Interfaces
- Consumes: `partners` (existente), `service_orders` (existente), `partner_notifications` (existente)
- Produces: Tabelas novas com RLS, índices, seeds, views; RPCs de validação (tasks 3, 4)

### Steps

- [ ] **Step 1.1: Write migration 01 — partner_plans**

```sql
-- Catálogo de planos com seed
CREATE TABLE public.partner_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  description text,
  price_monthly numeric(10,2) NOT NULL DEFAULT 0,
  promo_price numeric(10,2),
  promo_months integer DEFAULT 0,
  max_active_fichas integer NOT NULL,
  max_afiliados_per_ficha integer NOT NULL,
  allows_photos boolean NOT NULL DEFAULT false,
  allows_advanced_reports boolean NOT NULL DEFAULT false,
  allows_goals_economy boolean NOT NULL DEFAULT false,
  ai_daily_limit integer NOT NULL DEFAULT 5,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

INSERT INTO partner_plans (slug, name, price_monthly, promo_price, promo_months,
  max_active_fichas, max_afiliados_per_ficha, allows_photos, allows_advanced_reports,
  allows_goals_economy, ai_daily_limit, sort_order) VALUES
('basico', 'Básico', 0, NULL, 0, 2, 2, false, false, false, 5, 1),
('premium', 'Premium', 49.99, 34.99, 5, 5, 5, true, true, true, -1, 2),
('cortesia', 'Cortesia VIP', 0, NULL, 0, -1, -1, true, true, true, -1, 3);

ALTER TABLE partner_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY "partner_plans_select_active" ON partner_plans FOR SELECT USING (is_active = true);
CREATE POLICY "admin_all_partner_plans" ON partner_plans FOR ALL USING (public.is_admin());
```

- [ ] **Step 1.2: Run migration 01**

```bash
supabase db push --include-all
```
Expected: Tabela criada, 3 rows seed, policies ativas.

- [ ] **Step 1.3: Write migration 02 — partner_subscriptions**

```sql
CREATE TABLE public.partner_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.partner_plans(id),
  mp_preapproval_id text UNIQUE,
  mp_preapproval_plan_id text,
  status text NOT NULL CHECK (status IN ('pending', 'active', 'paused', 'cancelled', 'expired')),
  current_period_start timestamptz NOT NULL,
  current_period_end timestamptz NOT NULL,
  promo_ends_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  metadata jsonb DEFAULT '{}',
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX idx_partner_subscriptions_partner ON partner_subscriptions(partner_id);
CREATE INDEX idx_partner_subscriptions_mp ON partner_subscriptions(mp_preapproval_id);
CREATE INDEX idx_partner_subscriptions_status ON partner_subscriptions(status);

ALTER TABLE partner_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "partner_select_own_sub" ON partner_subscriptions FOR SELECT USING (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
);
CREATE POLICY "admin_all_subscriptions" ON partner_subscriptions FOR ALL USING (public.is_admin());
```

- [ ] **Step 1.4: Run migration 02** — `supabase db push --include-all`

- [ ] **Step 1.5: Write migration 03 — partner_fichas**

```sql
CREATE TABLE public.partner_fichas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  client_name text NOT NULL,
  client_phone text,
  client_email text,
  client_cpf text,
  client_address text,
  equipment_type text NOT NULL CHECK (equipment_type IN ('Ar Condicionado', 'Geladeira', 'Máquina de Lavar', 'TV/Monitor', 'Outros')),
  equipment_brand text,
  equipment_model text,
  equipment_serial text,
  description text NOT NULL,
  has_afiliacao boolean NOT NULL DEFAULT false,
  afiliado_partner_ids uuid[] DEFAULT '{}',
  status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'agendada', 'em_andamento', 'concluida', 'cancelada')),
  scheduled_date timestamptz,
  service_order_id uuid REFERENCES public.service_orders(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX idx_partner_fichas_partner ON partner_fichas(partner_id);
CREATE INDEX idx_partner_fichas_active ON partner_fichas(partner_id, status) WHERE status IN ('aberta', 'agendada', 'em_andamento');
CREATE INDEX idx_partner_fichas_client ON partner_fichas(client_phone, client_cpf);

ALTER TABLE partner_fichas ENABLE ROW LEVEL SECURITY;
CREATE POLICY "partner_crud_own_fichas" ON partner_fichas FOR ALL USING (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
) WITH CHECK (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
);
CREATE POLICY "afiliado_select_ficha" ON partner_fichas FOR SELECT USING (
  id IN (
    SELECT f.id FROM partner_fichas f
    JOIN partners p ON p.user_id = auth.uid()
    WHERE p.id = ANY(f.afiliado_partner_ids)
  )
);
CREATE POLICY "admin_all_fichas" ON partner_fichas FOR ALL USING (public.is_admin());
```

- [ ] **Step 1.6: Run migration 03**

- [ ] **Step 1.7: Write migration 04 — partner_clients**

```sql
CREATE TABLE public.partner_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text,
  email text,
  cpf text,
  address text,
  address_street text,
  address_number text,
  address_neighborhood text,
  address_city text,
  address_state text,
  address_zipcode text,
  equipment_history jsonb DEFAULT '[]',
  total_fichas integer NOT NULL DEFAULT 0,
  total_spent numeric(12,2) NOT NULL DEFAULT 0,
  last_service_at timestamptz,
  tags text[] DEFAULT '{}',
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX idx_partner_clients_partner ON partner_clients(partner_id);
CREATE INDEX idx_partner_clients_search ON partner_clients USING gin (to_tsvector('portuguese', name || ' ' || COALESCE(phone, '') || ' ' || COALESCE(cpf, '')));

ALTER TABLE partner_clients ENABLE ROW LEVEL SECURITY;
CREATE POLICY "partner_crud_own_clients" ON partner_clients FOR ALL USING (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
) WITH CHECK (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
);
CREATE POLICY "admin_all_clients" ON partner_clients FOR ALL USING (public.is_admin());
```

- [ ] **Step 1.8: Run migration 04**

- [ ] **Step 1.9: Write migration 05 — partner_goals**

```sql
CREATE TABLE public.partner_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  month date NOT NULL,
  target_revenue numeric(12,2) NOT NULL DEFAULT 0,
  savings_target numeric(12,2) NOT NULL DEFAULT 0,
  savings_percentage numeric(5,2) NOT NULL DEFAULT 0,
  auto_savings boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE (partner_id, month)
);

CREATE INDEX idx_partner_goals_partner_month ON partner_goals(partner_id, month DESC);

ALTER TABLE partner_goals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "partner_crud_own_goals" ON partner_goals FOR ALL USING (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
) WITH CHECK (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
);
CREATE POLICY "admin_all_goals" ON partner_goals FOR ALL USING (public.is_admin());

-- View progress
CREATE VIEW public.partner_goals_progress AS
SELECT
  g.*,
  COALESCE(SUM(so.partner_value) FILTER (WHERE so.status = 'completed'
    AND so.completed_at >= g.month
    AND so.completed_at < g.month + interval '1 month'), 0) AS actual_revenue,
  COALESCE(SUM(so.partner_value) FILTER (WHERE so.status = 'completed'
    AND so.completed_at >= g.month
    AND so.completed_at < g.month + interval '1 month'), 0) * (g.savings_percentage / 100) AS projected_savings
FROM partner_goals g
LEFT JOIN service_orders so ON COALESCE(so.accepted_by, so.partner_id) = g.partner_id
GROUP BY g.id;
```

- [ ] **Step 1.10: Run migration 05**

- [ ] **Step 1.11: Write migration 06 — partner_ai_usage**

```sql
CREATE TABLE public.partner_ai_usage (
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  usage_date date NOT NULL DEFAULT CURRENT_DATE,
  gemini_calls integer NOT NULL DEFAULT 0,
  admin_escalations integer NOT NULL DEFAULT 0,
  PRIMARY KEY (partner_id, usage_date)
);

ALTER TABLE partner_ai_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY "partner_own_ai_usage" ON partner_ai_usage FOR ALL USING (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
);
CREATE POLICY "admin_all_ai_usage" ON partner_ai_usage FOR ALL USING (public.is_admin());
```

- [ ] **Step 1.12: Run migration 06**

- [ ] **Step 1.13: Write migration 07 — partner_chat**

```sql
CREATE TABLE public.partner_chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'bot' CHECK (status IN ('bot', 'aguardando_admin', 'com_admin', 'encerrado')),
  subject text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.partner_chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.partner_chat_sessions(id) ON DELETE CASCADE,
  sender text NOT NULL CHECK (sender IN ('partner', 'bot', 'admin')),
  content text NOT NULL,
  read_by_admin boolean DEFAULT false,
  read_by_partner boolean DEFAULT false,
  metadata jsonb DEFAULT '{}',
  created_at timestamptz DEFAULT now()
);

CREATE INDEX idx_partner_chat_sessions_partner ON partner_chat_sessions(partner_id);
CREATE INDEX idx_partner_chat_messages_session ON partner_chat_messages(session_id);

ALTER TABLE partner_chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_chat_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "partner_own_sessions" ON partner_chat_sessions FOR ALL USING (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
) WITH CHECK (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
);
CREATE POLICY "partner_own_messages" ON partner_chat_messages FOR ALL USING (
  session_id IN (SELECT id FROM partner_chat_sessions WHERE partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid()))
) WITH CHECK (
  session_id IN (SELECT id FROM partner_chat_sessions WHERE partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid()))
);
CREATE POLICY "admin_all_partner_chat" ON partner_chat_sessions FOR ALL USING (public.is_admin());
CREATE POLICY "admin_all_partner_messages" ON partner_chat_messages FOR ALL USING (public.is_admin());
```

- [ ] **Step 1.14: Run migration 07**

- [ ] **Step 1.15: Write migration 08 — partner_warranty**

```sql
-- Template de garantia personalizado
CREATE TABLE public.partner_warranty_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  logo_url text,
  company_name text NOT NULL,
  company_phone text,
  company_email text,
  company_address text,
  company_cpf_cnpj text,
  warranty_title text NOT NULL DEFAULT 'Certificado de Garantia',
  warranty_text text NOT NULL,
  warranty_days integer NOT NULL DEFAULT 90,
  terms_conditions text,
  footer_text text,
  primary_color text DEFAULT '#C9A84C',
  font_family text DEFAULT 'Inter',
  show_qr_code boolean DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE (partner_id)
);

CREATE INDEX idx_partner_warranty_partner ON partner_warranty_templates(partner_id);

ALTER TABLE public.partner_warranty_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "partner_crud_own_warranty" ON partner_warranty_templates FOR ALL USING (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
) WITH CHECK (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
);
CREATE POLICY "admin_all_warranty" ON partner_warranty_templates FOR ALL USING (public.is_admin());

-- Log de PDFs gerados
CREATE TABLE public.partner_warranty_pdfs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  template_id uuid NOT NULL REFERENCES public.partner_warranty_templates(id),
  source_type text NOT NULL CHECK (source_type IN ('service_order', 'partner_ficha')),
  source_id uuid NOT NULL,
  client_name text NOT NULL,
  equipment_description text NOT NULL,
  service_date timestamptz NOT NULL,
  warranty_expires_at timestamptz NOT NULL,
  pdf_url text NOT NULL,
  pdf_size_bytes integer,
  generated_at timestamptz DEFAULT now(),
  generated_by uuid REFERENCES auth.users(id)
);

CREATE INDEX idx_warranty_pdfs_partner ON partner_warranty_pdfs(partner_id);
CREATE INDEX idx_warranty_pdfs_source ON partner_warranty_pdfs(source_type, source_id);

ALTER TABLE public.partner_warranty_pdfs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "partner_own_warranty_pdfs" ON partner_warranty_pdfs FOR SELECT USING (
  partner_id IN (SELECT id FROM partners WHERE user_id = auth.uid())
);
CREATE POLICY "admin_all_warranty_pdfs" ON partner_warranty_pdfs FOR ALL USING (public.is_admin());
```

- [ ] **Step 1.16: Run migration 08**

- [ ] **Step 1.17: Commit**

```bash
git add supabase/migrations/2026112100000[1-7]*.sql
git commit -m "feat: core tables for partner advanced panel (plans, subs, fichas, clients, goals, ai_usage, chat)"
```

---

## Task 2: Migrações — Campos em Partners, Tipos Notificação, Triggers de Limite

### Files
- Create: `supabase/migrations/20261121000008_partners_add_plan_fields.sql`
- Create: `supabase/migrations/20261121000009_partner_notifications_types.sql`
- Create: `supabase/migrations/20261121000010_ficha_limits_triggers.sql`

### Interfaces
- Consumes: Tabelas do Task 1
- Produces: Campos `current_plan_id`, `plan_status`, `plan_expires_at`, `promo_ends_at` em `partners`; CHECK expandido em `partner_notifications`; Triggers `check_ficha_limit`, `validate_afiliados_limit`, `block_photos_without_plan`

### Steps

- [ ] **Step 2.1: Write migration 09 — partners_add_plan_fields**

```sql
ALTER TABLE public.partners
  ADD COLUMN IF NOT EXISTS current_plan_id uuid REFERENCES public.partner_plans(id),
  ADD COLUMN IF NOT EXISTS plan_status text CHECK (plan_status IN ('active', 'expired', 'cancelled', 'grace_period')),
  ADD COLUMN IF NOT EXISTS plan_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS promo_ends_at timestamptz;

-- Default: todos atuais vão para Básico
UPDATE public.partners SET
  current_plan_id = (SELECT id FROM partner_plans WHERE slug = 'basico'),
  plan_status = 'active'
WHERE current_plan_id IS NULL;

CREATE INDEX idx_partners_current_plan ON partners(current_plan_id);
CREATE INDEX idx_partners_plan_status ON partners(plan_status);
```

- [ ] **Step 2.2: Run migration 09**

- [ ] **Step 2.3: Write migration 10 — partner_notifications_types**

```sql
ALTER TABLE public.partner_notifications
DROP CONSTRAINT IF EXISTS partner_notifications_type_check,
ADD CONSTRAINT partner_notifications_type_check
CHECK (type IN (
  'service_offer', 'offer_accepted', 'offer_expired', 'service_update',
  'payment_registered', 'rating_received',
  'ficha_created', 'ficha_scheduled', 'ficha_completed',
  'chat_admin_waiting', 'chat_admin_joined', 'chat_admin_closed',
  'plan_upgraded', 'plan_downgraded', 'plan_expired', 'promo_ending',
  'payment_received', 'payment_overdue',
  'goal_reached', 'savings_milestone',
  'ai_limit_warning', 'ai_limit_exceeded'
));
```

- [ ] **Step 2.4: Run migration 10**

- [ ] **Step 2.5: Write migration 11 — ficha_limits_triggers**

```sql
-- 1. Limite de fichas ativas
CREATE OR REPLACE FUNCTION public.check_ficha_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_plan partner_plans%ROWTYPE;
  v_active_count integer;
BEGIN
  SELECT pp.* INTO v_plan
  FROM partner_plans pp
  JOIN partners p ON p.current_plan_id = pp.id
  WHERE p.id = NEW.partner_id;
  
  IF v_plan.max_active_fichas = -1 THEN RETURN NEW; END IF;
  
  SELECT COUNT(*) INTO v_active_count
  FROM partner_fichas
  WHERE partner_id = NEW.partner_id
    AND status IN ('aberta', 'agendada', 'em_andamento');
  
  IF v_active_count >= v_plan.max_active_fichas THEN
    RAISE EXCEPTION 'Limite de fichas ativas atingido (máximo: %): conclua ou cancele uma ficha para criar nova', v_plan.max_active_fichas;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_check_ficha_limit
  BEFORE INSERT ON partner_fichas
  FOR EACH ROW EXECUTE FUNCTION public.check_ficha_limit();

-- 2. Limite de afiliados por ficha
CREATE OR REPLACE FUNCTION public.validate_afiliados_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_max integer;
BEGIN
  SELECT pp.max_afiliados_per_ficha INTO v_max
  FROM partner_plans pp
  JOIN partners p ON p.current_plan_id = pp.id
  WHERE p.id = NEW.partner_id;
  
  IF v_max = -1 THEN RETURN NEW; END IF;
  
  IF array_length(NEW.afiliado_partner_ids, 1) > v_max THEN
    RAISE EXCEPTION 'Máximo de % afiliados por ficha no seu plano', v_max;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_validate_afiliados_limit
  BEFORE INSERT OR UPDATE ON partner_fichas
  FOR EACH ROW EXECUTE FUNCTION public.validate_afiliados_limit();

-- 3. Bloquear fotos na OS sem plano que permita
CREATE OR REPLACE FUNCTION public.block_photos_without_plan()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_allows_photos boolean;
  v_accepted_by uuid;
BEGIN
  SELECT accepted_by INTO v_accepted_by
  FROM service_orders WHERE id = NEW.service_order_id;
  
  IF v_accepted_by IS NULL THEN RETURN NEW; END IF;
  
  SELECT pp.allows_photos INTO v_allows_photos
  FROM partner_plans pp
  JOIN partners p ON p.current_plan_id = pp.id
  WHERE p.id = v_accepted_by;
  
  IF NOT v_allows_photos THEN
    RAISE EXCEPTION 'Seu plano não permite adicionar fotos. Upgrade para Premium ou Cortesia.';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_block_photos_without_plan
  BEFORE INSERT ON service_order_photos
  FOR EACH ROW EXECUTE FUNCTION public.block_photos_without_plan();
```

- [ ] **Step 2.6: Run migration 11**

- [ ] **Step 2.7: Commit**

```bash
git add supabase/migrations/2026112100000[8-10]*.sql
git commit -m "feat: partner plan fields, notification types, limit triggers"
```

---

## Task 3: Migrações — Correção RPCs Ofertas (Bugs Contador)

### Files
- Create: `supabase/migrations/20261121000011_fix_get_partner_offers.sql`
- Create: `supabase/migrations/20261121000012_fix_accept_expire_offers.sql`

### Interfaces
- Consumes: `service_orders`, `order_items`, `partner_notifications`
- Produces: RPCs corrigidos `get_partner_offers()`, `accept_service_offer()`, `expire_service_offers()`

### Steps

- [ ] **Step 3.1: Write migration 12 — fix_get_partner_offers**

```sql
CREATE OR REPLACE FUNCTION public.get_partner_offers()
RETURNS TABLE (
  id uuid,
  client_name text,
  client_phone text,
  address text,
  scheduled_date timestamptz,
  category text,
  service_type text,
  commission_percentage numeric,
  total numeric,
  offer_expires_at timestamptz,
  created_at timestamptz,
  order_id uuid,
  order_item_id integer,
  item_name text,
  item_description text,
  notes text,
  latitude numeric,
  longitude numeric
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_partner_id uuid;
BEGIN
  SELECT p.id INTO v_partner_id
  FROM public.partners p WHERE p.user_id = auth.uid();
  
  IF v_partner_id IS NULL THEN RETURN; END IF;
  
  RETURN QUERY
  SELECT
    so.id,
    so.client_name,
    so.client_phone,
    so.address,
    so.scheduled_date,
    so.category,
    oi.service_type,  -- CORRIGIDO: era so.service_type (inexistente)
    so.commission_percentage,
    so.total,
    so.offer_expires_at,
    so.created_at,
    so.order_id,
    so.order_item_id,
    oi.item_name,
    oi.description AS item_description,
    o.notes,
    so.latitude,
    so.longitude
  FROM public.service_orders so
  LEFT JOIN public.order_items oi ON oi.id = so.order_item_id
  LEFT JOIN public.orders o ON o.id = so.order_id
  WHERE so.status = 'offered'
    AND so.offer_expires_at > now()
    AND v_partner_id = ANY(so.offered_to)
  ORDER BY so.offer_expires_at ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_partner_offers() TO authenticated;
```

- [ ] **Step 3.2: Run migration 12**

- [ ] **Step 3.3: Write migration 13 — fix_accept_expire_offers**

```sql
-- accept_service_offer: apagar notificação do aceitador TAMBÉM
CREATE OR REPLACE FUNCTION public.accept_service_offer(
  p_service_order_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_partner_id uuid;
  v_updated int;
BEGIN
  SELECT id INTO v_partner_id
  FROM public.partners WHERE user_id = auth.uid();
  
  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'Parceiro não encontrado para o usuário atual';
  END IF;
  
  UPDATE public.service_orders SET
    status = 'accepted',
    accepted_by = v_partner_id,
    accepted_at = now(),
    partner_id = v_partner_id,
    updated_at = now()
  WHERE id = p_service_order_id
    AND status = 'offered'
    AND offer_expires_at > now()
    AND v_partner_id = ANY(offered_to);
  
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN RETURN false; END IF;
  
  -- REMOVER notificação de TODOS (incluindo quem aceitou)
  DELETE FROM public.partner_notifications
  WHERE service_order_id = p_service_order_id
    AND type = 'service_offer';
  
  -- Confirmação para quem aceitou
  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id)
  VALUES (v_partner_id, 'offer_accepted', 'Serviço aceito!',
          'Você aceitou o serviço. Acesse os detalhes.', p_service_order_id);
  
  RETURN true;
END;
$$;

-- expire_service_offers: notificar ANTES de zerar offered_to
CREATE OR REPLACE FUNCTION public.expire_service_offers()
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count int := 0;
  v_so RECORD;
  v_offered_to uuid[];
BEGIN
  FOR v_so IN
    SELECT id, offered_to FROM public.service_orders
    WHERE status = 'offered' AND offer_expires_at < now()
  LOOP
    v_offered_to := v_so.offered_to;  -- Guardar ANTES do UPDATE
    
    UPDATE public.service_orders SET
      status = 'expired',
      offered_to = NULL,
      offered_at = NULL,
      offer_expires_at = NULL,
      updated_at = now()
    WHERE id = v_so.id;
    
    -- Notificar parceiros que receberam a oferta
    IF v_offered_to IS NOT NULL AND array_length(v_offered_to, 1) > 0 THEN
      INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id)
      SELECT unnest(v_offered_to), 'offer_expired', 'Oferta expirada',
             'Uma oferta de serviço expirou sem aceite.', v_so.id;
    END IF;
    
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.accept_service_offer(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.expire_service_offers() TO authenticated;
```

- [ ] **Step 3.4: Run migration 13**

- [ ] **Step 3.5: Commit**

```bash
git add supabase/migrations/2026112100001[1-2]*.sql
git commit -m "fix: partner offers RPCs - correct service_type join, cleanup notifications on accept/expire"
```

---

## Task 4: Backend — API Routes Mercado Pago Preapproval (Criar, Webhook)

### Files
- Create: `app/api/mercadopago/preapproval/create/route.ts`
- Modify: `app/api/mercadopago/webhook/route.ts` (adicionar handlers `subscription_preapproval`, `subscription_authorized_payment`)

### Interfaces
- Consumes: `partner_subscriptions`, `partner_plans`, `partners`, env `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`
- Produces: `POST /api/mercadopago/preapproval/create` → `{ init_point, preapproval_id }`; Webhook processa eventos MP e atualiza `partner_subscriptions` + `partners`

### Steps

- [ ] **Step 4.1: Write `preapproval/create/route.ts`**

```typescript
// POST /api/mercadopago/preapproval/create
// Body: { plan_slug: 'premium', partner_id }
// 1. Validar plano existe e é premium
// 2. Buscar partner (email, nome)
// 3. Calcular valor: promo_price se promo_months > 0 senão price_monthly
// 4. Criar preapproval no MP:
//    POST https://api.mercadopago.com/preapproval
//    Headers: Authorization: Bearer MP_ACCESS_TOKEN
//    Body: {
//      preapproval_plan_id: process.env.MP_PREAPPROVAL_PLAN_PREMIUM, // opcional
//      reason: `Assinatura ${plan.name} - AR Consertos`,
//      external_reference: partner_id,
//      payer_email: partner.email,
//      auto_recurring: {
//        frequency: 1,
//        frequency_type: "months",
//        transaction_amount: promo_price || price_monthly,
//        currency_id: "BRL",
//        start_date: new Date().toISOString(),
//        end_date: promo_months > 0 ? new Date(Date.now() + promo_months * 30 * 24 * 60 * 60 * 1000).toISOString() : undefined
//      },
//      back_url: `${process.env.NEXT_PUBLIC_APP_URL}/parceiro/planos?success=true`,
//      status: "authorized"
//    }
// 5. Salvar em partner_subscriptions: status='pending', mp_preapproval_id, current_period_start/end
// 6. Retornar { init_point, preapproval_id }
```

- [ ] **Step 4.2: Test create route manually** — `curl -X POST localhost:3000/api/mercadopago/preapproval/create -H "Content-Type: application/json" -d '{"plan_slug":"premium","partner_id":"..."}'` → espera `{init_point, preapproval_id}`

- [ ] **Step 4.3: Modify `webhook/route.ts` — adicionar handlers**

```typescript
// Dentro do handler POST principal, após validar assinatura x-signature:
const topic = searchParams.get('topic') || searchParams.get('type');
const resourceId = searchParams.get('id') || searchParams.get('data.id');

switch (topic) {
  case 'subscription_preapproval':
    await handlePreapprovalNotification(resourceId);
    break;
  case 'subscription_authorized_payment':
    await handleAuthorizedPayment(resourceId);
    break;
  // ... existentes: payment, merchant_order, etc.
}

async function handlePreapprovalNotification(preapprovalId: string) {
  // GET /preapproval/{id}
  const preapproval = await mpGet(`/preapproval/${preapprovalId}`);
  const partnerId = preapproval.external_reference;
  const sub = await supabase.from('partner_subscriptions').select('*').eq('mp_preapproval_id', preapprovalId).single();
  
  if (preapproval.status === 'authorized') {
    // Ativar assinatura
    const plan = await supabase.from('partner_plans').select('*').eq('slug', 'premium').single();
    const promoEndsAt = plan.promo_months > 0 ? new Date(Date.now() + plan.promo_months * 30 * 24 * 60 * 60 * 1000) : null;
    
    await supabase.from('partner_subscriptions').update({
      status: 'active',
      current_period_start: new Date(preapproval.auto_recurring.start_date),
      current_period_end: new Date(preapproval.auto_recurring.start_date),
      promo_ends_at: promoEndsAt?.toISOString(),
    }).eq('mp_preapproval_id', preapprovalId);
    
    await supabase.from('partners').update({
      current_plan_id: plan.id,
      plan_status: 'active',
      promo_ends_at: promoEndsAt?.toISOString(),
    }).eq('id', partnerId);
    
    // Notificar parceiro
    await supabase.rpc('create_partner_notification', { ... });
  } else if (['paused', 'cancelled'].includes(preapproval.status)) {
    await supabase.from('partner_subscriptions').update({ status: preapproval.status, cancelled_at: new Date().toISOString() }).eq('mp_preapproval_id', preapprovalId);
    await supabase.from('partners').update({ current_plan_id: (SELECT id FROM partner_plans WHERE slug='basico'), plan_status: 'expired' }).eq('id', partnerId);
  }
}

async function handleAuthorizedPayment(paymentId: string) {
  // GET /authorized_payments/{id}
  const payment = await mpGet(`/authorized_payments/${paymentId}`);
  const preapprovalId = payment.preapproval_id;
  
  // Atualizar current_period_end
  await supabase.from('partner_subscriptions').update({
    current_period_end: new Date(payment.date_created),
  }).eq('mp_preapproval_id', preapprovalId);
  
  // Verificar se é 5º pagamento (promo_months)
  const { data: sub } = await supabase.from('partner_subscriptions').select('*').eq('mp_preapproval_id', preapprovalId).single();
  const { data: plan } = await supabase.from('partner_plans').select('*').eq('id', sub.plan_id).single();
  
  // Contar pagamentos feitos
  const { count } = await supabase.from('payment_history').select('*', { count: 'exact', head: true }).eq('subscription_id', sub.id);
  
  if (plan.promo_months > 0 && count === plan.promo_months) {
    // 5º pagamento: atualizar preapproval no MP para preço cheio
    await mpPut(`/preapproval/${preapprovalId}`, {
      auto_recurring: { transaction_amount: plan.price_monthly, currency_id: "BRL" }
    });
    await supabase.from('partner_subscriptions').update({ promo_ends_at: new Date().toISOString() }).eq('id', sub.id);
    await supabase.from('partners').update({ promo_ends_at: new Date().toISOString() }).eq('id', sub.partner_id);
  }
  
  // Registrar em payment_history (se tabela existe)
}
```

- [ ] **Step 4.4: Test webhook localmente** — usar `ngrok` + MP sandbox, simular `subscription_preapproval` authorized → verifica `partner_subscriptions` e `partners` atualizados

- [ ] **Step 4.5: Commit**

```bash
git add app/api/mercadopago/preapproval/create/route.ts app/api/mercadopago/webhook/route.ts
git commit -m "feat: MP preapproval create + webhook handlers for subscription_preapproval/authorized_payment"
```

---

## Task 5: Backend — RPCs Admin (Atribuir Plano, Cancelar, Reativar)

### Files
- Create: `supabase/migrations/20261121000013_admin_partner_plan_actions.sql`

### Interfaces
- Consumes: `partners`, `partner_plans`, `partner_subscriptions`
- Produzes: RPCs `admin_set_partner_plan(partner_id, plan_slug, expires_at?)`, `admin_cancel_partner_subscription(partner_id)`, `admin_reactivate_partner_subscription(partner_id)`

### Steps

- [ ] **Step 5.1: Write migration 14 — admin_partner_plan_actions**

```sql
-- Admin atribui plano (inclui Cortesia)
CREATE OR REPLACE FUNCTION public.admin_set_partner_plan(
  p_partner_id uuid,
  p_plan_slug text,
  p_expires_at timestamptz DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_plan_id uuid;
  v_old_plan_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores';
  END IF;
  
  SELECT id INTO v_plan_id FROM partner_plans WHERE slug = p_plan_slug AND is_active = true;
  IF v_plan_id IS NULL THEN
    RAISE EXCEPTION 'Plano não encontrado';
  END IF;
  
  SELECT current_plan_id INTO v_old_plan_id FROM partners WHERE id = p_partner_id;
  
  -- Atualizar partner
  UPDATE partners SET
    current_plan_id = v_plan_id,
    plan_status = 'active',
    plan_expires_at = p_expires_at,
    promo_ends_at = CASE WHEN p_plan_slug = 'premium' THEN now() + interval '5 months' ELSE NULL END,
    updated_at = now()
  WHERE id = p_partner_id;
  
  -- Criar/atualizar subscription record
  INSERT INTO partner_subscriptions (partner_id, plan_id, status, current_period_start, current_period_end, promo_ends_at)
  VALUES (p_partner_id, v_plan_id, 'active', now(), 
    COALESCE(p_expires_at, now() + interval '1 month'),
    CASE WHEN p_plan_slug = 'premium' THEN now() + interval '5 months' ELSE NULL END
  )
  ON CONFLICT (partner_id) DO UPDATE SET
    plan_id = v_plan_id,
    status = 'active',
    current_period_start = now(),
    current_period_end = COALESCE(p_expires_at, now() + interval '1 month'),
    promo_ends_at = CASE WHEN p_plan_slug = 'premium' THEN now() + interval '5 months' ELSE NULL END,
    mp_preapproval_id = NULL,
    updated_at = now();
  
  -- Notificar parceiro
  INSERT INTO partner_notifications (partner_id, type, title, message, data)
  VALUES (p_partner_id, 'plan_upgraded', 'Plano alterado!',
          'Seu plano foi alterado para ' || p_plan_slug || ' pela administração.',
          jsonb_build_object('plan', p_plan_slug, 'by_admin', true));
  
  RETURN true;
END;
$$;

-- Admin cancela assinatura ativa
CREATE OR REPLACE FUNCTION public.admin_cancel_partner_subscription(
  p_partner_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_basico_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores';
  END IF;
  
  SELECT id INTO v_basico_id FROM partner_plans WHERE slug = 'basico';
  
  UPDATE partners SET
    current_plan_id = v_basico_id,
    plan_status = 'cancelled',
    plan_expires_at = now(),
    promo_ends_at = NULL,
    updated_at = now()
  WHERE id = p_partner_id;
  
  UPDATE partner_subscriptions SET
    status = 'cancelled',
    cancelled_at = now(),
    cancel_reason = 'Cancelado pela administração',
    updated_at = now()
  WHERE partner_id = p_partner_id AND status = 'active';
  
  INSERT INTO partner_notifications (partner_id, type, title, message)
  VALUES (p_partner_id, 'plan_downgraded', 'Plano cancelado',
          'Sua assinatura foi cancelada pela administração. Você voltou para o plano Básico.');
  
  RETURN true;
END;
$$;

-- Admin reativa (cria nova assinatura Premium sem MP)
CREATE OR REPLACE FUNCTION public.admin_reactivate_partner_subscription(
  p_partner_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN public.admin_set_partner_plan(p_partner_id, 'premium', NULL);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_set_partner_plan(uuid, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cancel_partner_subscription(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reactivate_partner_subscription(uuid) TO authenticated;
```

- [ ] **Step 5.2: Run migration 13**

- [ ] **Step 5.3: Commit**

```bash
git add supabase/migrations/20261121000013_admin_partner_plan_actions.sql
git commit -m "feat: admin RPCs for partner plan management (set, cancel, reactivate)"
```

---

## Task 6: Backend — API Routes Parceiro (Fichário, Clientes, Metas, Chat, Planos)

### Files
- Create: `app/api/partner/fichas/route.ts` (GET, POST)
- Create: `app/api/partner/fichas/[id]/route.ts` (GET, PATCH, DELETE)
- Create: `app/api/partner/fichas/[id]/convert-to-so/route.ts` (POST)
- Create: `app/api/partner/clientes/route.ts` (GET, POST)
- Create: `app/api/partner/clientes/[id]/route.ts` (GET, PATCH)
- Create: `app/api/partner/goals/route.ts` (GET, PATCH)
- Create: `app/api/partner/chat/route.ts` (POST — Gemini streaming)
- Create: `app/api/partner/chat/escalate/route.ts` (POST — chamar admin)
- Create: `app/api/partner/chat/sessions/route.ts` (GET)
- Create: `app/api/partner/plans/route.ts` (GET — catálogo + assinatura atual)
- Create: `app/api/partner/plans/subscribe/route.ts` (POST — chama MP preapproval)
- Create: `app/api/partner/plans/cancel/route.ts` (POST — cancelar assinatura)
- Create: `app/api/partner/warranty/template/route.ts` (GET, PATCH — template garantia)
- Create: `app/api/partner/warranty/generate/route.ts` (POST — gerar PDF garantia)

### Interfaces
- Consumes: Tabelas Task 1-2, RPCs Task 3, 5, hooks `usePartner`, `useAuth`
- Produzes: JSON responses tipados, validação Zod, rate limiting

### Steps

- [ ] **Step 6.1: Write `fichas/route.ts` (GET, POST)**

```typescript
// GET: listar fichas do parceiro logado com filtros (status, search, page)
// query: status?, search?, page?, limit?
// RPC ou query direta com RLS

// POST: criar ficha
// Body: { client_name, client_phone, client_email, client_cpf, client_address,
//         equipment_type, equipment_brand, equipment_model, equipment_serial,
//         description, has_afiliacao, afiliado_partner_ids[], scheduled_date?, notes? }
// Validação Zod + trigger check_ficha_limit + validate_afiliados_limit
// Se client_phone/cpf novo → upsert em partner_clients
// Retorna ficha criada
```

- [ ] **Step 6.2: Write `fichas/[id]/route.ts` (GET, PATCH, DELETE)**

```typescript
// PATCH: atualizar status, scheduled_date, afiliado_partner_ids, notes
// Se status -> 'agendada' e scheduled_date: notificação ficha_scheduled + aviso admin
// Se status -> 'concluida': completed_at = now(), notificação ficha_completed
// DELETE: só se status IN ('aberta', 'cancelada') → hard delete
```

- [ ] **Step 6.3: Write `fichas/[id]/convert-to-so/route.ts`**

```typescript
// POST: cria service_order a partir da ficha
// Chama RPC create_service_offer? Não — cria OS direta com status 'accepted' ou 'assigned_partner'
// Vincula ficha.service_order_id = new_so_id
// Atualiza ficha status = 'agendada'
// Notifica admin (nova OS para gerenciar)
```

- [ ] **Step 6.4: Write `clientes/route.ts` e `clientes/[id]/route.ts`**

```typescript
// GET: listar clientes do parceiro (busca nome/phone/cpf, paginação)
// POST: criar cliente (upsert por phone/cpf)
// PATCH: atualizar tags, notes, address
```

- [ ] **Step 6.5: Write `goals/route.ts`**

```typescript
// GET: busca/cria partner_goals para mês atual (date_trunc('month', now()))
// Retorna view partner_goals_progress (actual_revenue, projected_savings)
// PATCH: atualiza target_revenue, savings_target, savings_percentage, auto_savings
```

- [ ] **Step 6.6: Write `chat/route.ts` (Gemini streaming)**

```typescript
// POST: { messages: [{role, content}], session_id? }
// 1. Verificar limite IA: partner_ai_usage (Básico: 5/dia, Premium/Cortesia: -1)
// 2. Se session_id: retomar; senão criar partner_chat_sessions
// 3. Salvar msg do parceiro
// 4. Chamar Gemini (system prompt específico parceiro) com streaming
// 5. Salvar resposta do bot
// 6. Incrementar partner_ai_usage.gemini_calls
// 7. Retornar ReadableStream (SSE ou Vercel AI SDK stream)
```

- [ ] **Step 6.7: Write `chat/escalate/route.ts`**

```typescript
// POST: { session_id }
// Atualiza session status = 'aguardando_admin'
// Cria notificação partner_notifications type='chat_admin_waiting' para todos admins (via user_private)
// Push notification para admins (se configurado)
```

- [ ] **Step 6.8: Write `chat/sessions/route.ts` (GET)**

```typescript
// Lista sessões do parceiro com última msg, status, unread count
```

- [ ] **Step 6.9: Write `plans/route.ts` (GET)**

```typescript
// Retorna: partner_plans (ativos), assinatura atual (partner_subscriptions), partner.current_plan_id, plan_status, promo_ends_at
// Frontend usa para renderizar cards + status
```

- [ ] **Step 6.10: Write `plans/subscribe/route.ts` (POST)**

```typescript
// Body: { plan_slug: 'premium' }
// Chama POST /api/mercadopago/preapproval/create
// Retorna { init_point } → frontend faz redirect
```

- [ ] **Step 6.11: Write `plans/cancel/route.ts` (POST)**

```typescript
// Busca partner_subscriptions ativa
// Se mp_preapproval_id: PUT MP /preapproval/{id} { status: 'cancelled' }
// Atualiza local status = 'cancelled'
// Webhook MP fará o resto (volta para Básico)
```

- [ ] **Step 6.12: Write `warranty/template/route.ts` (GET, PATCH)**

```typescript
// GET: retorna partner_warranty_templates do parceiro logado (ou cria default se não existir)
// PATCH: atualiza template (logo_url, company_*, warranty_text, warranty_days, terms, footer, colors)
// Validação Zod: warranty_days > 0, warranty_text obrigatório
// Upload logo → supabase storage (bucket: partner-assets) → retorna URL assinada
// Retorna template atualizado
```

- [ ] **Step 6.13: Write `warranty/generate/route.ts` (POST)**

```typescript
// POST: { source_type: 'service_order' | 'partner_ficha', source_id: uuid }
// 1. Chama RPC generate_warranty_pdf(source_type, source_id)
// 2. Recebe template + source data + warranty_expires_at
// 3. Gera PDF client-side com jsPDF + html2canvas (ou server-side via edge function)
//    - Inclui: logo, dados empresa, dados cliente, equipamento, data serviço, validade, QR code (validação online)
// 4. Upload PDF → supabase storage (bucket: warranty-pdfs, path: {partner_id}/{source_type}_{source_id}_{timestamp}.pdf)
// 5. Cria signed URL (1 ano)
// 6. Insere log em partner_warranty_pdfs
// 7. Retorna { pdf_url, warranty_expires_at }
```

- [ ] **Step 6.14: Commit**

```bash
git add app/api/partner/
git commit -m "feat: partner API routes (fichas, clientes, goals, chat, plans)"
```

---

## Task 7: Backend — API Routes Admin (Plano Parceiro, Relatório, Gerenciar Serviços)

### Files
- Create: `app/api/admin/partners/[id]/plan/route.ts` (PATCH — admin_set_partner_plan)
- Create: `app/api/admin/partners/[id]/plan/cancel/route.ts` (POST — admin_cancel_partner_subscription)
- Create: `app/api/admin/partners/dashboard/reports/route.ts` (GET — relatório consolidado)
- Modify: `app/private/parceiros/dashboard/page.tsx` (adicionar botões Devolver/Cancelar no "Gerenciar Serviços")

### Interfaces
- Consumes: RPCs Task 5, `partner_goals_progress`, `service_orders`, `partners`
- Produzes: JSON relatório, ações na UI admin

### Steps

- [ ] **Step 7.1: Write `admin/partners/[id]/plan/route.ts`**

```typescript
// PATCH: { plan_slug, expires_at? }
// Valida admin (is_admin())
// Chama RPC admin_set_partner_plan
// Retorna sucesso
```

- [ ] **Step 7.2: Write `admin/partners/[id]/plan/cancel/route.ts`**

```typescript
// POST: chama RPC admin_cancel_partner_subscription
```

- [ ] **Step 7.3: Write `admin/partners/dashboard/reports/route.ts`**

```typescript
// GET: query params: month?, partner_id?
// Agrega:
// - total_partners, active_partners
// - total_revenue (sum partner_value completed)
// - total_commission (sum commission_value)
// - partners_with_goals_met (count onde actual_revenue >= target_revenue)
// - avg_conversion_rate (accepted/offers)
// - avg_duration_hours
// - overdue_partners (open > 7d)
// - ranking: partner_id, name, revenue, commission, services, rating
// Retorna JSON + opção ?format=csv|pdf
```

- [ ] **Step 7.4: Modify `app/private/parceiros/dashboard/page.tsx` — Gerenciar Serviços**

```typescriptx
// Na lista de activeSOs, adicionar 2 botões por OS:
// 1. "Devolver ao Admin" → PATCH service_orders: status='offered', accepted_by=NULL, partner_id=NULL, offered_to=NULL, offered_at=NULL, offer_expires_at=NULL
//    + notificação admin + parceiro
// 2. "Cancelar/Arquivar" → status='cancelled', cancellation_reason='Devolvido/Cancelado pelo admin'
//    + notificação
// Ambos via supabase.rpc ou update direto (admin tem RLS full)
```

- [ ] **Step 7.5: Commit**

```bash
git add app/api/admin/ app/private/parceiros/dashboard/page.tsx
git commit -m "feat: admin partner plan API, consolidated reports, manage services actions"
```

---

## Task 8: Frontend — Páginas Parceiro (Fichário, Clientes, Planos, Faturamento Expandido)

### Files
- Create: `app/parceiro/fichario/page.tsx` (lista + filtros)
- Create: `app/parceiro/fichario/nova/page.tsx` (criar)
- Create: `app/parceiro/fichario/[id]/page.tsx` (detalhe, editar, converter em OS, **botão Gerar Garantia**)
- Create: `app/parceiro/clientes/page.tsx` (lista, busca, tags)
- Create: `app/parceiro/clientes/[id]/page.tsx` (detalhe, histórico)
- Create: `app/parceiro/planos/page.tsx` (cards, assinar, status)
- Modify: `app/parceiro/faturamento/page.tsx` (abas: Visão Geral, Metas & Economia, Detalhado, Export)
- Modify: `app/parceiro/layout.tsx` (badge ofertas corrigido: usar `offers.length`)
- Create: `app/parceiro/configuracoes/garantia/page.tsx` (**NOVO** - config template garantia)
- Modify: `app/parceiro/servicos/[id]/page.tsx` (**botão Gerar Garantia** para Premium)
- Create: `components/partner/FichaCard.tsx`, `FichaForm.tsx`, `AfiliadoSelector.tsx`, `ClientList.tsx`, `GoalsEconomyPanel.tsx`, `PlanCard.tsx`, `PlanBadge.tsx`, `OfferBadgeFixed.tsx`, `WarrantyConfigForm.tsx`, `WarrantyPreview.tsx`, `WarrantyPDFGenerator.tsx`

### Interfaces
- Consomes: API routes Task 6, hooks `usePartner`, `usePartnerOffers` (corrigido), `useAuth`
- Produzes: UI responsiva, dark theme, validação client-side Zod

### Steps

- [ ] **Step 8.1: Create `FichaCard.tsx`, `FichaForm.tsx`, `AfiliadoSelector.tsx`**

```tsx
// FichaCard: cliente, equipamento, status badge, afiliados (avatars), ações (editar, agendar, converter)
// FichaForm: react-hook-form + Zod schema, AfiliadoSelector (multi-select parceiros ativos mesma categoria)
// AfiliadoSelector: busca partners onde categoria overlap + active=true, max selections = plano.max_afiliados_per_ficha
```

- [ ] **Step 8.2: Create `app/parceiro/fichario/page.tsx`**

```tsx
// Lista com tabs status (aberta, agendada, em_andamento, concluida, cancelada)
// Busca por cliente/telefone/CPF
// Botão "Nova Ficha" → /fichario/nova
// Skeleton loading, empty states
```

- [ ] **Step 8.3: Create `app/parceiro/fichario/nova/page.tsx`**

```tsx
// Form completo (FichaForm)
// On submit: POST /api/partner/fichas → redirect /fichario/[id]
```

- [ ] **Step 8.4: Create `app/parceiro/fichario/[id]/page.tsx`**

```tsx
// Detalhe: info cliente, equipamento, descrição, afiliados, status, scheduled_date
// Ações: Editar (modal), Agendar (date picker + salvar + notificação admin), Converter em OS (POST convert-to-so)
// Se service_order_id: link para /parceiro/servicos/[id]
// Histórico de mudanças (auditoria)
```

- [ ] **Step 8.4: Create `ClientList.tsx`, `app/parceiro/clientes/page.tsx`, `clientes/[id]/page.tsx`**

```tsx
// Clientes: tabela com busca, tags, total_fichas, total_spent, last_service
// Detalhe: fichas do cliente, equipamentos, timeline
```

- [ ] **Step 8.5: Create `PlanCard.tsx`, `PlanBadge.tsx`, `app/parceiro/planos/page.tsx`**

```tsx
// PlanCard: nome, preço, badge promo "R$ 34,99 nos 5 primeiros meses", lista recursos (check/xx), botão Assinar/Atual
// PlanBadge: componente reutilizável no header (Básico=cinza, Premium=dourado, Cortesia=roxo)
// /planos: GET /api/partner/plans → renderiza 3 cards, destaca plano atual
// Botão "Assinar Premium" → POST /api/partner/plans/subscribe → redirect init_point
// Se Premium ativo: botão "Cancelar assinatura" → POST /api/partner/plans/cancel
```

- [ ] **Step 8.6: Modify `app/parceiro/faturamento/page.tsx` — Abas + Metas**

```tsx
// Tabs: ["Visão Geral", "Metas & Economia", "Detalhado"]
// Visão Geral: cards KPI + gráfico barras 6 meses (recharts) + comparativo
// Metas & Economia (Premium+): GoalsEconomyPanel com inputs target_revenue, savings_percentage, auto_savings
//   - Progress bar circular (actual_revenue / target_revenue)
//   - Economia projetada = actual_revenue * savings_percentage / 100
//   - Botão "Salvar metas" → PATCH /api/partner/goals
// Detalhado: tabela existente + filtros + export CSV (Papa Parse) + export PDF (jsPDF-autoTable)
```

- [ ] **Step 8.7: Create `OfferBadgeFixed.tsx` + Modify `app/parceiro/layout.tsx`**

```tsx
// OfferBadgeFixed: usa usePartnerOffers() → offers.length (não unreadCount)
// Substituir badge em layout.tsx linha 230-234 e 280-284
```

- [ ] **Step 8.8: Create `WarrantyConfigForm.tsx`, `WarrantyPreview.tsx`, `app/parceiro/configuracoes/garantia/page.tsx`**

```tsx
// WarrantyConfigForm: react-hook-form + Zod
// Campos: logo (upload → storage), company_name, company_phone, company_email, company_address, company_cpf_cnpj
// warranty_title, warranty_text (textarea com placeholders: {{client_name}}, {{equipment}}, {{service_date}}, {{warranty_days}}, {{partner_name}})
// warranty_days (number, min 1), terms_conditions, footer_text
// primary_color (color picker), font_family (select), show_qr_code (checkbox)
// WarrantyPreview: renderiza PDF em tempo real com dados mock (iframe ou canvas)
// page.tsx: GET /api/partner/warranty/template → preenche form; PATCH ao salvar; preview lateral
// Badge: só acessível se plano permite warranty_pdf (Premium/Cortesia)
```

- [ ] **Step 8.9: Create `WarrantyPDFGenerator.tsx` + Modify `app/parceiro/fichario/[id]/page.tsx` e `app/parceiro/servicos/[id]/page.tsx`**

```tsx
// WarrantyPDFGenerator: botão "Gerar Garantia" (só se status === 'concluida' ou 'completed')
//   - Chama POST /api/partner/warranty/generate { source_type, source_id }
//   - Mostra loading "Gerando PDF..."
//   - Recebe pdf_url → abre em nova aba / download
//   - Toast sucesso + link para download
// Ficha page: source_type='partner_ficha'
// OS page: source_type='service_order'
// Validação: plano Premium/Cortesia (usePartner() → plan.allows_warranty_pdf)
```

- [ ] **Step 8.10: Commit**

```bash
git add app/parceiro/fichario app/parceiro/clientes app/parceiro/planos app/parceiro/faturamento/page.tsx app/parceiro/layout.tsx components/partner/
git commit -m "feat: partner pages - fichario, clientes, planos, faturamento avancado, badge fix"
```

---

## Task 9: Frontend — Chat Parceiro (IA + Admin) + Notificações

### Files
- Create: `app/parceiro/chat/page.tsx`
- Create: `components/partner/PartnerChat.tsx`
- Create: `app/private/parceiros/[id]/chat/page.tsx` (admin)
- Create: `components/admin/PartnerChatAdmin.tsx`
- Modify: `app/parceiro/layout.tsx` (link chat no menu)
- Modify: `src/hooks/usePartnerNotifications.ts` (tipos novos já cobertos pelo CHECK expandido)

### Interfaces
- Consomes: API routes Task 6.6-6.8, `partner_chat_sessions`, `partner_chat_messages`, Realtime Supabase
- Produzes: Chat tempo real, streaming Gemini, escalação admin, notificações unificadas

### Steps

- [ ] **Step 9.1: Create `PartnerChat.tsx`**

```tsx
// useEffect: carrega sessões (GET /api/partner/chat/sessions)
// Seleciona/cria sessão ativa
// Messages: Realtime em partner_chat_messages (filter session_id)
// Input: envia POST /api/partner/chat { messages, session_id }
// Streaming: ler ReadableStream, renderizar chunks
// Badge limite IA: "X/5 hoje" (Básico) ou "Ilimitado" (Premium)
// Botão "Falar com Admin" → POST /api/partner/chat/escalate → status aguardando_admin
// Toast "Administrador notificado. Aguarde..."
// Quando admin entra: status com_admin, msg "Admin entrou no chat"
```

- [ ] **Step 9.2: Create `app/parceiro/chat/page.tsx`**

```tsx
// Layout: sidebar sessões (mobile drawer) + area chat
// Header: status badge (Bot / Aguardando Admin / Com Admin / Encerrado)
// Empty state: "Nenhuma conversa. Envie uma mensagem para começar."
```

- [ ] **Step 9.3: Create `PartnerChatAdmin.tsx` + `app/private/parceiros/[id]/chat/page.tsx`**

```tsx
// Admin vê lista de parceiros com chat aguardando (status=aguardando_admin)
// Clica → abre chat do parceiro
// Messages Realtime, input envia sender='admin'
// Botão "Devolver para IA" → status=bot
// Botão "Encerrar" → status=encerrado
// Notificação partner quando admin entra/sai
```

- [ ] **Step 9.4: Modify `app/parceiro/layout.tsx` — Menu Chat**

```tsx
// Adicionar em portalNav: { href: '/parceiro/chat', label: 'Chat', icon: MessageSquare }
// Badge notificações chat: unreadCount filtrando type IN ('chat_admin_waiting', 'chat_admin_joined')
```

- [ ] **Step 9.5: Commit**

```bash
git add app/parceiro/chat app/private/parceiros/[id]/chat components/partner/PartnerChat.tsx components/admin/PartnerChatAdmin.tsx
git commit -m "feat: partner chat (Gemini + admin escalation), admin chat panel"
```

---

## Task 10: Frontend — Admin Partner Detail (Aba Plano, Atribuição Cortesia)

### Files
- Modify: `app/private/parceiros/[id]/page.tsx` (nova aba "Plano")
- Create: `components/admin/PartnerPlanPanel.tsx`

### Interfaces
- Consomes: RPCs Task 5, `partner_plans`, `partner_subscriptions`
- Produzes: UI para admin atribuir plano, ver assinatura MP, cancelar/reativar

### Steps

- [ ] **Step 10.1: Create `PartnerPlanPanel.tsx`**

```tsx
// Mostra: plano atual (badge), status, expira em, promo ends at
// Tabela assinaturas (partner_subscriptions) com MP preapproval_id, status, períodos
// Seletor: "Atribuir plano" → select [Básico, Premium, Cortesia VIP] + input date expires_at (opcional)
// Botão "Aplicar" → POST /api/admin/partners/[id]/plan
// Se Premium ativo: botão "Cancelar assinatura" → POST /api/admin/partners/[id]/plan/cancel
// Se cancelado/expirado: botão "Reativar Premium" → POST reactivate (RPC admin_reactivate_partner_subscription)
// Alertas: "Promoção acaba em X dias" se promo_ends_at próximo
```

- [ ] **Step 10.2: Modify `app/private/parceiros/[id]/page.tsx`**

```tsx
// TABS adicionar "plano"
// Import PartnerPlanPanel
// Renderizar na aba
```

- [ ] **Step 10.3: Commit**

```bash
git add app/private/parceiros/[id]/page.tsx components/admin/PartnerPlanPanel.tsx
git commit -m "feat: admin partner detail - plan tab with Cortesia assignment, MP subscription view"
```

---

## Task 11: Testes Integrados (Playwright) — Critérios de Aceitação

### Files
- Create: `tests/partner-plans.spec.ts`
- Create: `tests/partner-fichario.spec.ts`
- Create: `tests/partner-chat.spec.ts`
- Create: `tests/partner-billing.spec.ts`
- Create: `tests/admin-partner-management.spec.ts`
- Create: `tests/partner-warranty.spec.ts`

### Steps

- [ ] **Step 11.1: Write `partner-plans.spec.ts`**

```typescript
// 1. Login parceiro Básico → /parceiro/planos → vê 3 cards, Básico marcado "Atual"
// 2. Clica "Assinar Premium" → redirect MP sandbox → paga → volta → vê badge Premium dourado
// 3. Verifica fichas: cria 5 → 6ª dá erro limite
// 4. Verifica fotos: tenta add foto na OS → sucesso (Premium)
// 5. Verifica IA: 6 msgs → "Ilimitado" (Premium)
// 6. Admin atribui Cortesia → parceiro vê badge roxo, cria 20 fichas sem erro
```

- [ ] **Step 11.2: Write `partner-fichario.spec.ts`**

```typescript
// 1. Cria ficha com cliente novo → aparece em /clientes
// 2. Add 3 afiliados (Básico) → erro "Máximo 2"
// 3. Converte ficha em OS → service_order_id preenchido, status agendada
// 4. Remarca data → notificação admin criada (verificar DB)
// 5. Outro parceiro NÃO vê a ficha nem o cliente
```

- [ ] **Step 11.3: Write `partner-chat.spec.ts`**

```typescript
// 1. Básico: 6 msgs → bloqueio limite
// 2. Clica "Falar com Admin" → notificação admin
// 3. Admin responde → parceiro recebe realtime
// 4. Admin "Devolver para IA" → status bot
```

- [ ] **Step 11.4: Write `partner-billing.spec.ts`**

```typescript
// 1. Meta R$ 10.000, economia 20% → OS R$ 500 concluída → progress 5%, economia R$ 100
// 2. Auto-economia ON → conclui OS → log salvo
// 3. Export CSV/PDF funciona
// 4. Admin relatório: ranking, comissão, metas
```

- [ ] **Step 11.5: Write `admin-partner-management.spec.ts`**

```typescript
// 1. Admin "Devolver ao Admin" em OS → status offered, accepted_by null, parceiro notificado
// 2. Admin "Cancelar/Arquivar" → status cancelled, histórico mantido
// 3. Admin atribui Cortesia com expiração → parceiro volta Básico após data
```

- [ ] **Step 11.6: Write `partner-warranty.spec.ts`**

```typescript
// 1. Premium acessa /parceiro/configuracoes/garantia → form completo visível
// 2. Preenche logo, textos, prazo 90 dias, cores → preview atualiza em tempo real
// 3. Salva template → GET /api/partner/warranty/template retorna dados salvos
// 4. OS concluída: botão "Gerar Garantia" aparece → clica → PDF gerado com dados corretos
// 5. Ficha concluída: botão "Gerar Garantia" aparece → PDF gerado
// 6. PDF inclui: logo, empresa, cliente, equipamento, data, validade 90d, QR code
// 7. Básico tenta acessar /configuracoes/garantia → redirect /planos com toast "Upgrade necessário"
// 8. Básico tenta gerar garantia via API → erro 403 "Upgrade para Premium"
// 9. Log salvo em partner_warranty_pdfs (verificar DB)
// 10. Admin vê PDFs no relatório consolidado
```

- [ ] **Step 11.7: Run all tests**

```bash
npm run test:e2e
# Expected: all PASS
```

- [ ] **Step 11.8: Commit**

```bash
git add tests/
git commit -m "test: e2e tests for partner advanced panel (plans, fichario, chat, billing, admin)"
```

---

## Execution Order Summary

| Fase | Tasks | Entregável |
|------|-------|------------|
| 1. Banco | 1, 2, 3 | Migrações aplicadas (incl. warranty), RPCs corrigidos, triggers ativos |
| 2. Backend Core | 4, 5 | MP Preapproval create/webhook, RPCs admin |
| 3. Backend API Parceiro | 6 | 13 rotas API funcionando (incl. warranty template/generate) |
| 4. Backend API Admin | 7 | 3 rotas admin + ações dashboard |
| 5. Frontend Parceiro | 8, 9 | 8 páginas + componentes (incl. garantia config, PDF generator), chat funcional |
| 6. Frontend Admin | 10 | Aba Plano no detalhe do parceiro |
| 7. Testes | 11 | 6 suítes Playwright passando (incl. warranty) |

---

## Plan Complete

**Plan saved to:** `docs/superpowers/plans/2026-11-21-painel-parceiro-avancado.md`

**Recommended execution:** **Subagent-driven** — As tasks têm interfaces bem definidas entre si (RPCs, API contracts, tipos TypeScript), mas cada fase depende da anterior (banco → backend → frontend). Subagent permite revisão independente por fase e isola contexto. Custo aceitável para 12 tasks.

**Please review the plan. Does it capture what you want, and which approach should we use?**