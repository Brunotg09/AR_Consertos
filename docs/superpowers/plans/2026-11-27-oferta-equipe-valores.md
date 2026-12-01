# Oferta v2 + Equipe e Valores — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar oferta com destino múltiplo + tipo de OS, seção "Equipe e Valores" (equipe com divisão de valores em oferta e ficha), OS do parceiro e split de pagamento no MP.

**Architecture:** Migration única cria `service_team_members`, coluna `os_type` e 3 RPCs (`save_service_suite` → na verdade `save_service_team`, `create_service_offer` nova assinatura, `update_service_offer`). Frontend: dialog do admin ganha destino multi + os_type + modo edição; componente `EquipeValoresSection` reusado entre parceiro e admin; rota de PDF do parceiro; rota de equipe consome RPC.

**Tech Stack:** Next.js 14.2.35 (App Router), React 18, supabase-js 2.58, zod 3.23, pdf-lib 1.17, Playwright 1.65, Tailwind + shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-11-27-oferta-equipe-valores-design.md` (seções 2.5 e 4 têm o SQL e os contratos de API completos — o plano cita, não repete).

## Global Constraints

- `npx tsc --noEmit` deve ficar limpo após **cada** task.
- `app/api/chat/route.ts` é **intocável** (exceto ordem de modelos — não aplica aqui).
- Não matar processos node nem apagar `.next` (dev server do usuário na porta 3000).
- Migration aplicada pelo **usuário no SQL Editor do Supabase** (CLI não tem acesso ao projeto `tyzwzjhwoldzxcybhwda`).
- Categorias válidas: `'Ar Condicionado', 'Geladeira', 'Máquina de Lavar', 'TV/Monitor', 'Outros'`.
- Plano Básico: `max_afiliados_per_ficha = 1`; Premium/Cortesia: `-1` (ilimitado).
- Líquido = `total × (1 − commission_percentage/100)`; soma da equipe ≤ líquido.
- `os_type ∈ {'ar_consertos','partner','none'}`; padrão `ar_consertos`.
- Estilos seguem o sistema existente: dourado `#C9A84C`, cards `border-white/10`, fontes `font-bebas`, `text-xs/text-sm text-white/50`.
- Componentes usam `"use client"` + `toast` de `sonner` (padrão do repo).
- Edições em `page.tsx` grandes: preferir script Node de replace quando o edit tool falhar com acentos/templates.

## Review Focus

Input classes e falhas que os testes das tasks não cobrem naturalmente:

1. **Dono × admin na autorização da RPC** — um parceiro dono A tentando salvar equipe de OS do parceiro B. *Teste:* Task 5, step de teste manual 403 com payload de outro dono (validação no servidor: dono via `ficha.partner_id` / `so.accepted_by OR partner_id`).
2. **Soma no limite exato** (dono = líquido − membros, arredondamento de centavos). *Teste:* Task 5 — RPC aceita soma == líquido (`0.001` de tolerância) e rejeita `+0.01`.
3. **Oferta aceita sem equipe não muda o comportamento de pagamento** (regressão). *Teste:* Task 10 — `split` só é montado quando há membros; caso sem equipe percorre o payload atual byte a byte.
4. **`os_type='ar_consertos'` não pode ser trocado depois que documento existe** e **`none` nunca gera OS da AR**. *Teste:* Task 8 — rota rejeita troca após geração (arquivo/marker) e `none` só permite variante `partner`.
5. **Lista do membro** — parceiro adicionado vê a OS, mas **não pode salvar** a equipe (só dono/admin). *Teste:* Task 6/7 — `can_edit=false` para membro; botão Salvar oculto.

---

### Task 1: Migration SQL

**Files:**
- Create: `supabase/migrations/20261127000001_service_team_and_offer_v2.sql`
- Create: `supabase/migrations/20261127000002_remove_legacy_affiliados.sql`

**Interfaces:**
- Produces: tabelas/RPCs consumidos por Tasks 4–9. Assinaturas exatas na spec §2.5.

**Notas de segurança** (decisões travadas, o corpo do SQL está na spec §2.5):
- Nada de `SECURITY DEFINER` sem guarda: `save_service_team` e `update_service_offer` exigem `is_admin()` OU idêntidade conferida via `auth.uid()` com `SECURITY INVOKER`. `create_service_offer` mantém `is_admin()`.
- Divisão: cada função recebe **uma** assinatura nova (drop da antiga + create) para não criar ambiguidade.
- `CREATE OR REPLACE` nunca em função que outros objetos dependem sem checar; `DROP TRIGGER IF EXISTS` com os 2 nomes possíveis antes de dropar coluna.
- Task 1 gera **só** o arquivo; aplicação é manual (step final).

- [ ] **Step 1: Escrever `20261127000001_...sql`** com os blocos da spec §2.5 (itens 1–8), ajustando conforme as notas acima: `save_service_team` com INVOKER + validação de identidade; `update_service_offer` idem; `create_service_offer` novo DROP+CREATE com 6 params.
- [ ] **Step 2: Escrever `20261127000002_...sql`** com drop do trigger (2 nomes), função e coluna `afiliado_partner_ids` (spec §2.5 item 9).
- [ ] **Step 3: Conferir se o `CREATE TABLE service_orders` legado tem `amount_paid`** (usado em `get_service_net_total` e na RPC) — `grep amount_paid` nas migrations.
- [ ] **Step 4: Handoff** — entregar os 2 caminhos pro usuário rodar no SQL Editor. Aguardar confirmação antes de Task 2 (TS depende do drop).

### Task 2: Remover afiliado legado do código

**Files:**
- Modify: `src/lib/partner-api-helpers.ts:96-97,113-114` (FichaCreateSchema/FichaUpdateSchema)
- Modify: `src/lib/security.ts:290-291,346-348`
- Modify: `app/api/partner/fichas/route.ts:157-158`
- Modify: `app/api/partner/service-orders/route.ts:215,302-303`
- Modify: `app/parceiro/servicos/novo/page.tsx:41-42,62-63,100-103,144,177-178,453-460`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: drop da coluna (Task 1 Step 2).
- Produces: schemas sem `has_afiliacao`/`afiliado_partner_ids` — Task 7 não herda esses campos.

- [ ] **Step 1: `grep -rn "afiliado\|has_afiliacao" --include=*.ts --include=*.tsx`** para lista fechada de usos (a contagem prévia era 13).
- [ ] **Step 2: Remover campos dos schemas zod** (`FichaCreateSchema`, `FichaUpdateSchema`, `security.ts` Input/normalizador) mantendo os `.default([])` residuais fora.
- [ ] **Step 3: Remover dos inserts** das rotas `fichas` e `service-orders` e do form `servicos/novo` (estado, handler de toggle, checkbox JSX e `afiliado_partner_ids` no POST).
- [ ] **Step 4: `npx tsc --noEmit`** → esperado limpo.
- [ ] **Step 5: Commit** `git add ... && git commit -m "refactor: remove afiliado legado (schema novo service_team_members)"`.

### Task 3: Contador de fichas, tag "Oferta" e links de ficha (404)

**Files:**
- Modify: `app/parceiro/servicos/page.tsx:80-84,110,159`
- Modify: `app/parceiro/clientes/[id]/page.tsx:260`
- Test: `npx tsc --noEmit` + inspeção visual

**Interfaces:**
- Consumes: GET de serviços já retorna `is_ficha_only` e `ficha.service_order_id` (existe hoje? — Step 1 checa; se não vier, adicionar ao select da rota GET).

- [ ] **Step 1: Conferir se `ficha` no payload do GET inclui `service_order_id`** (`app/api/partner/service-orders/route.ts`, select do `partner_fichas!service_order_id` e do `fichasPendentes`).
- [ ] **Step 2: `activeCount`** — adicionar `&& (s.is_ficha_only || s.ficha)` conforme spec §3.4.
- [ ] **Step 3: Tag "Oferta"** — OS sem ficha com status `accepted` ganha badge `text-[#C9A84C] border-[#C9A84C]/40` "Oferta".
- [ ] **Step 4: Link de ficha-only** — `is_ficha_only ? (s.ficha?.service_order_id ? /parceiro/servicos/${id} : /parceiro/servicos) : ...` (spec §7.5); idem em `clientes/[id]`.
- [ ] **Step 5: `npx tsc --noEmit`** → limpo. **Commit.**

### Task 4: Dialog do admin — destino múltiplo, tipo de OS, modo edição

**Files:**
- Modify: `src/components/admin/PassarParaParceiroDialog.tsx` (estado, 2 seções novas, RPC nova)
- Modify: `app/private/pedidos/page.tsx` (~linha 2380-2470: diálogo de atribuir; ~linha 3306: montagem do dialog) — botão "Editar oferta"
- Test: `npx tsc --noEmit`

**Interfaces:**
- Produces: `PassarParaParceiroDialog` com props novas `mode?: "create" | "edit"` e `initialData?: { status, category, commission_percentage, hours, partner_ids, os_type, accepted_by }`; RPC `create_service_offer(p_service_order_id, p_category, p_commission_percentage, p_expiration_hours, p_partner_ids, p_os_type)` e `update_service_offer(...)`.

- [ ] **Step 1: Estado novo no dialog** — `destMode: "all" | "specific"`, `selectedIds: string[]`, `osType`, `mode`, `initialData` + `useEffect` de hidratação no open.
- [ ] **Step 2: Busca de parceiros da categoria** — mesma query do count (`.contains("categories",[category])`, `.select("id,full_name,mp_account_id,partner_plans...")`) renderizando checkbox-list; `partnerCount` vira `selectedIds.length` em modo specific.
- [ ] **Step 3: Radio cards de OS** — 3 opções com textos da spec §7.1 (AR travada / parceiro / sem OS).
- [ ] **Step 4: `handleConfirm` ramificado** — `mode==="edit"` → `update_service_offer` senão `create_offered_service_order` + `create_service_offer` com os 2 params novos; push best-effort para os alvos efetivos (specific → só `selectedIds`).
- [ ] **Step 5: Em `pedidos/page.tsx`** — quando a OS selecionada tem `status==="offered"`, mostrar botão "Editar oferta" que abre o dialog em modo edit com `initialData` (select dos campos atuais da OS incluindo `offered_to`/`os_type`/`offer_expires_at`).
- [ ] **Step 6: `npx tsc --noEmit`** → limpo. **Commit.**

### Task 5: API `/api/partner/service-team`

**Files:**
- Create: `app/api/partner/service-team/route.ts`
- Test: `npx tsc --noEmit` + teste manual com curl/sessão

**Interfaces:**
- Consumes: RPC `save_service_team(p_ficha_id, p_service_order_id, p_members)` (spec §4.1).
- Produces: `POST {ficha_id?, service_order_id?, members:[{partner_id,role,value}]}` → `{ok, net_total, owner_value, members_total, max_members}`; `GET ?service_order_id=|?ficha_id=` → payload da spec §4.2.

- [ ] **Step 1: POST** — `getPartnerId()`/`requireAdmin()` (helpers existentes), zod `ServiceTeamPostSchema`, chama RPC, mapeia erro do banco para `badRequest(msg)` (400) preservando a mensagem do RAISE EXCEPTION.
- [ ] **Step 2: GET** — resolve âncora (spec §3.5: `partner_fichas.service_order_id` OU OS), liga `service_team_members` + `partners(full_name, mp_account_id)` + plano do dono (`getEffectivePartnerPlan` → `limits.maxAfiliadosPerFicha`), monta resposta com `can_edit` = dono ou admin.
- [ ] **Step 3: Validação de identidade no cliente** — antes de chamar a RPC, conferir dono/admin (a RPC do Task 1 tem a guarda; aqui só garantir 403 amigável).
- [ ] **Step 4: `npx tsc --noEmit`** → limpo. **Commit.**

### Task 6: Componente `EquipeValoresSection`

**Files:**
- Create: `src/components/EquipeValoresSection.tsx`
- Test: `npx tsc --noEmit`

**Interfaces:**
- Consumes: `GET/POST /api/partner/service-team`; `usePartnerPlan()` (`limits.maxAfiliadosPerFicha`, `isPremium`); `usePartner()` (id).
- Produces: `export default function EquipeValoresSection({ serviceOrderId, fichaId, mode }: { serviceOrderId?: string; fichaId?: string; mode?: "partner" | "admin" })`.

- [ ] **Step 1: Estrutura** — fetch do GET, state `team`, `members`; render lista (linha dono `owner` + membros com input R$), banner admin em `mode==="admin"`, badge MP por membro.
- [ ] **Step 2: Modal "Adicionar pessoa"** — busca entre parceiros ativos (`supabase.from("partners").select`), bloqueia quando `members.length >= maxAfiliadosPerFicha` (banner de aviso igual ao mockup), não adiciona duplicado.
- [ ] **Step 3: Barra de soma + validação** — `soma > net_total` → barra vermelha + botão Salvar desabilitado; saldo vira valor do dono (auto) exceto em modo admin.
- [ ] **Step 4: Salvar** — POST + toasts (sucesso / erro 400 com a mensagem do banco). Omissão de `role:"owner"` na remoção do dono nunca acontece (dono fixo).
- [ ] **Step 5: `npx tsc --noEmit`** → limpo. **Commit.**

### Task 7: Integração nas páginas (parceiro + admin)

**Files:**
- Modify: `app/parceiro/servicos/[orderId]/page.tsx` (montar `<EquipeValoresSection serviceOrderId={orderId} />`)
- Modify: `app/private/pedidos/page.tsx` (montar `<EquipeValoresSection serviceOrderId={...} mode="admin" />` no detalhe da OS)
- Test: `npx tsc --noEmit` + manual

- [ ] **Step 1: Parceiro** — importar e montar após o cabeçalho/antes dos botões de status, oculto quando `so.status === "offered"` (ainda sem dono).
- [ ] **Step 2: Admin** — montar no detalhe da OS com `mode="admin"` (local onde hoje aparecem dados de parceiro).
- [ ] **Step 3: `npx tsc --noEmit`** → limpo. **Commit.**

### Task 8: OS do parceiro (PDF)

**Files:**
- Create: `app/api/partner/os/generate/route.ts`
- Create: `src/lib/generatePartnerOSPDF.ts`
- Modify: `app/parceiro/servicos/[orderId]/page.tsx` (botão "Gerar OS")
- Test: `npx tsc --noEmit` + manual

**Interfaces:**
- Consumes: spec §6.1 (tabela de comportamento) e §4.3 (autorização).
- Produces: `POST /api/partner/os/generate { service_order_id, preview? }` → PDF; `generatePartnerOSPDF({mode:"basic"|"custom", order, template})`.

- [ ] **Step 1: Rota** — `getPartnerId`, busca OS + `os_type`, resolve âncora (ficha? exige dono), autorização dono/admin, switch por `os_type` conforme spec §6.1 (AR → variante AR; partner → basic/custom conforme plano; none → só partner).
- [ ] **Step 2: Gerador `generatePartnerOSPDF`** — pdf-lib A4 (mesma estrutura de `warranty/generate`): cabeçalho com `template.company_name/primary_color` (basic: brand neutro sem checklist), campos da OS, tabela de serviços, marcações de conclusão só em `custom`, assinaturas.
- [ ] **Step 3: Botão no detalhe** — "Gerar OS" visível conforme `os_type` (none → "Criar OS" que grava `os_type='partner'` via RPC admin? **não** — `os_type='none'` deixa o parceiro gerar direto: rota com `os_type=none` + `variant=partner` gera e grava `os_type='partner'` para travar). Marcador de geração: grava `os_generated_at`? **Simplificação aprovada:** tabela `partner_os_pdfs` já existe? *cheque* — se não, usar `service_orders.signature` não serve; usar coluna `os_generated_at timestamptz` adicionada na migration (adicionar ao SQL do Task 1 se faltar).
- [ ] **Step 4: `npx tsc --noEmit`** → limpo. **Commit.**

### Task 9: Lista inclui OS onde é membro

**Files:**
- Modify: `app/api/partner/service-orders/route.ts:88` (filtro `.or`)
- Test: `npx tsc --noEmit` + manual (membro vê a OS)

- [ ] **Step 1: Query auxiliar** `service_team_members` por `partner_id` (role='member') → ids de `service_order_id`; anexar `id.in.(...)` ao `.or` existente.
- [ ] **Step 2: Detalhe** — confirmar que a página `[orderId]` não filtra dono (o GET é por id; se houver guard de propriedade, relaxar para membro).
- [ ] **Step 3: `npx tsc --noEmit`** → limpo. **Commit.**

### Task 10: Split no MP com fallback

**Files:**
- Modify: `app/api/mercadopago/pay/route.ts:318-345` (bloco do split)
- Test: `npx tsc --noEmit` + manual

**Interfaces:**
- Produces: helper local `buildTeamSplit(db, soId, amountCents, commissionPct, ownerId)` → `{ receivers } | null`; `null` (ou erro) ⇒ caminho atual intacto.

- [ ] **Step 1: Helper** — busca equipe pela âncora; se `members.length===0` → null. Senão: confere `mp_account_id` numérico de todos; monta `split: [{receiver_id: comissão→AR? não — application_fee permanece, members recebem via split}]`. **Decisão técnica da spec §5.1:** tenta `split` só com os membros (comissão continua via `application_fee`, dono via `collector_id`) — se MP rejeitar a combinação, cai no catch pro fluxo atual.
- [ ] **Step 2: Integração** — `try { if (split) payload.split = split } catch` + log; resposta de erro do MP com "split" → retry **uma vez** sem split (idempotente: mesma request).
- [ ] **Step 3: Registro interno** — já garantido pelo `service_team_members` (Task 5); nada a gravar no pay.
- [ ] **Step 4: `npx tsc --noEmit`** → limpo. **Commit.**

### Task 11: Testes e2e + validação final

**Files:**
- Create: `tests/oferta-equipe.spec.ts`
- Test: `npx tsc --noEmit`, `npx playwright test tests/oferta-equipe.spec.ts --project=chromium` (se dev server disponível)

- [ ] **Step 1: Testes** — cobrir os 12 cenários manuais da spec §11.1 que não dependem de credenciais indisponíveis; os que exigem login ficam documentados com `test.skip` + comentário (padrão do repo: credenciais via env).
- [ ] **Step 2: Rodar `npx tsc --noEmit`** → limpo. Rodar dev server (porta 3000, **não matar** o existente — usar porta alternativa se já estiver rodando).
- [ ] **Step 3: `npx playwright test`** nos specs afetados.
- [ ] **Step 4: Commit final** + relatório das pendências de SQL (usuário roda as 2 migrations).

---

## Ordem e dependências

```
Task 1 (SQL arquivo) ─┬→ Task 2 (drop TS) ─→ Task 5 (API) ─→ Task 6 (componente) ─→ Task 7 (páginas)
                       ├→ Task 3 (contador/links)            └→ Task 9 (lista membro)
                       ├→ Task 4 (dialog)                    └→ Task 10 (MP split)
                       └→ Task 8 (PDF, usa os_type)
Task 11 fecha.
```

Aplicação da migration é **gate manual**: Tasks 2+ exigem o banco já atualizado para teste manual; tsc e commits podem avançar antes.