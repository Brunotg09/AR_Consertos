# Metas & Economia (Admin) + Modal de Exportar — Design

**Data:** 2026-11-29
**Escopo:** `/private/relatorios`

---

## 1. Objetivo

1. Dar ao **admin** uma área de **Metas & Economia** (hoje só o parceiro tem).
2. Mover a seção **Exportar Dados** do rodapé para um **botão no menu superior** que abre **modal**.
3. Corrigir bugs encontrados na análise da página.

---

## 2. Decisões (aprovadas pelo usuário)

| Decisão | Escolha |
|---|---|
| Conceito de "Economia" | **Margem da empresa** (quanto sobra após repassar aos parceiros) + **lista de compras/melhorias** |
| Meta de investimento | **Lista de itens** (nome, valor estimado, status, valor pago) |
| Estrutura da página | **Aba nova "Metas & Economia"** — conteúdo atual permanece na aba "Análise" |
| Base da meta de receita | **Receita própria** (mesma base do card "Total Geral") |
| Exportar | Botão no header → **modal** com as 3 opções (JSON / PDF / CSV) |

---

## 3. Arquitetura

### 3.1 Dados (nova migration `20261129000001_company_goals.sql`)

Escopo **EMPRESA** — não reaproveita `partner_goals` (que tem `partner_id NOT NULL` + FK + RLS por parceiro).

```sql
company_goals           -- 1 linha por mês
  id             uuid PK
  month          date UNIQUE            -- primeiro dia do mês
  revenue_target numeric(12,2)          -- meta de receita PRÓPRIA
  margin_target  numeric(5,2)           -- margem % desejada (0-100)

company_investments    -- lista de compras/melhorias
  id              uuid PK
  goal_id         uuid NULL → company_goals(id) ON DELETE SET NULL
  title           text NOT NULL
  estimated_value numeric(12,2)
  paid_value      numeric(12,2)
  status          text CHECK IN ('planned','purchased','cancelled')
  notes           text
  purchased_at    timestamptz
```

- RLS: `admin_all_*` com `public.is_admin()` (mesmo padrão do restante).
- Trigger `updated_at` automático.
- `goal_id IS NULL` = item no **backlog** ("no que está precisando"), ainda sem mês definido.

### 3.2 Cálculos (server-side, rota `/api/admin/goals`)

```
receitaPropriaMes      = Σ order_items(próprios, sem partner_id/service_order_id)
faturamentoBruto       = receitaPropriaMes + Σ service_orders.total (OS concluídas com parceiro)
repasseParceiros       = Σ service_orders.partner_value
comissaoRecebida       = Σ service_orders.commission_value
investimentoGasto      = Σ company_investments.paid_value (status='purchased')
investimentoOrcado     = Σ company_investments.estimated_value (status != 'cancelled')

margemRetidaR$         = receitaPropriaMes + comissaoRecebida
margemRetida%          = margemRetidaR$ / faturamentoBruto
resultadoLiqR$         = margemRetidaR$ - repasseParceiros - investimentoGasto
margemMeta%            = company_goals.margin_target
faltaParaMargemR$      = (margemMeta% - margemRetida%) × faturamentoBruto
progressoMeta%         = receitaPropriaMes / revenue_target
projecaoMes            = receitaPropriaMes / diasPassados × diasDoMes
```

### 3.3 API

| Rota | Método | Descrição |
|---|---|---|
| `/api/admin/goals?month=YYYY-MM` | GET | meta + cálculos + itens |
| `/api/admin/goals` | PATCH | upsert meta (`revenue_target`, `margin_target`) |
| `/api/admin/goals/investments` | POST | cria item |
| `/api/admin/goals/investments` | PATCH | atualiza item (body com `id`) |
| `/api/admin/goals/investments/[id]` | DELETE | remove item |

Auth: `requireAdmin()` + `createAdminSupabase()` (service role).

### 3.4 UI

- `src/components/admin/AdminGoalsPanel.tsx` — componente isolado com os 3 blocos:
  - **A. Meta de Receita Mensal** — barra de progresso, %, falta, projeção
  - **B. Margem & Economia** — waterfall (faturamento → repasse → retido → investimento → resultado)
  - **C. Lista de Compras & Melhorias** — tabela + "novo item" + "marcar como comprado"
- `app/private/relatorios/page.tsx`:
  - Barra de abas: **Análise** | **Metas & Economia**
  - Header: botão **"Exportar"** (ícone Download) → `Dialog` com os 3 cards
  - Rodapé: seção "Exportar Dados" **removida**

---

## 4. Bugs corrigidos

| # | Arquivo | Bug | Correção |
|---|---|---|---|
| 1 | `app/api/admin/partners/dashboard/reports/route.ts:88` | `select("partner_id, target_revenue")` — coluna inexistente (real: `revenue_target`) → `partners_with_goals_met` sempre 0 | `revenue_target` |
| 2 | `app/private/relatorios/page.tsx:261` | `dailyRevenue.total` soma `order.total` (pedido inteiro, incl. itens de parceiro) enquanto `totals.total` = só receita própria → CSV/PDF divergem do card | `dailyRevenue.total` passa a somar só itens próprios |
| 3 | `app/private/relatorios/page.tsx:328` | Ticket médio = receita própria ÷ total de pedidos (inclui pedidos parcialmente delegados) | divide só por pedidos com receita própria |

---

## 5. Fora de escopo

- Remover a duplicação `DashboardCharts` × `RelatoriosCharts` (~500 linhas) — depende da decisão sobre as abas.
- Comparação com período anterior / delta %.
- Ranqueamento de parceiros por comissão dentro dos Relatórios (existe em `/private/parceiros/dashboard`).
- Margem real com tabela de custos/despesas (hoje não existe fonte de custo fixo).
