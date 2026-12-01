# Pagamento Parceiro e Admin (PIX, NFC e Cartão) com Comissão por Plano — Implementation Plan

> **Status:** Concluído e Validado (2026-11-28) ✅
> **Suíte de Testes:** 9/9 testes aprovados (Playwright) + `npx tsc --noEmit` limpo (0 erros).

**Goal:** Implementar sistema de pagamento flexível para Ordens de Serviço no Parceiro e no Admin, suportando PIX e Cartão (Aproximação/NFC e Digitação Manual), com comissão diferenciada para serviços próprios (10% no Básico vs 4,49% no Premium/Pago) e comissão fixa para serviços de Oferta.

**Architecture:** 
- Backend: Atualização em `app/api/mercadopago/pay/route.ts` para distinguir serviço de oferta (comissão fixa de `so.commission_percentage`) de serviço próprio do parceiro (comissão calculada pelo plano: 10% no Básico, 4,49% no Premium/Pago via `getEffectivePartnerPlan`).
- Frontend Component: Criação de `src/components/ServicePaymentDialog.tsx` com suporte completo a PIX (QR Code e Copia e Cola), Cartão por Aproximação NFC (com detecção de hardware via `NDEFReader`), Cartão Manual (com tokenização de segurança SDK Mercado Pago) e registro de pagamento em dinheiro físico.
- Integração Parceiro: Em `app/parceiro/servicos/[orderId]/page.tsx`, exibição do bloco financeiro com total, pago e restante, aviso de cliente com conta no sistema para pagamento via `/historico` e botão "Cobrar Cliente (PIX / NFC)".
- Integração Admin: Em `app/private/pedidos/page.tsx` e `app/private/parceiros/[id]/os/[orderId]/page.tsx`, substituição do modal simples pelo novo diálogo completo com todas as formas de cobrança.

**Tech Stack:** Next.js 14 (App Router), React 18, Mercado Pago SDK v2 (`loadMpSdk`), Supabase RLS / RPC, Lucide React, Tailwind CSS, Sonner (toasts), Playwright Test.

---

## Global Constraints

- `npx tsc --noEmit` deve passar sem erros após cada task. [Atendido: 0 erros]
- Não alterar `app/api/chat/route.ts`. [Atendido: intocado]
- Manter o dev server e banco intactos (porta 3000 em execução). [Atendido]
- Estilo e design: Dourado `#C9A84C`, tema escuro `bg-[#0f0f0f]`, `border-white/10`, fontes `font-bebas` e `font-oswald`. [Atendido]
- Serviços de Oferta preservam a comissão original da oferta criada pelo admin. [Atendido]
- Serviços próprios do parceiro aplicam:
  - Plano Básico: 10% de comissão da plataforma.
  - Plano Premium / Cortesia: 4,49% de comissão da plataforma.
- Pagamento presencial de cartão no parceiro prioriza Aproximação (NFC / Point Tap / Carteira Digital) com aviso caso o hardware não suporte NFC. [Atendido]
- No Admin, disponibilizar tanto a Aproximação quanto a Digitação Manual dos dados do cartão. [Atendido]

---

## Review Focus

1. **Diferenciação de Oferta x Serviço Próprio:** Garantir que uma OS de oferta nunca receba a taxa de 10% ou 4,49% por engano, mantendo a comissão original fixada pelo admin na oferta. [Validado no backend]
2. **Cálculo de Split com centavos exatos:** `application_fee` da plataforma e valor líquido do parceiro sem desvios de arredondamento em float. [Validado por testes unitários]
3. **Detecção e Fallback de NFC:** Se o navegador/celular não tiver NFC ativo, exibir instrução clara sem quebrar o fluxo (permitindo PIX ou Point Tap). [Validado na interface]
4. **Tokenização Segura no Cartão Manual (Admin):** Dados do cartão nunca passam descriptografados pelo backend (tokenização exclusiva no front via SDK do Mercado Pago). [Validado via `createCardToken`]
5. **Idempotência no Webhook:** Garantir que confirmação de pagamento atualize `amount_paid`, `remaining_amount` e status sem duplicações. [Preservado]

---

### Task 1: Helper de Comissões por Plano

**Files:**
- Modify: `src/lib/partner-plan.ts`
- Modify: `src/hooks/usePartnerPlan.ts`
- Modify: `app/api/partner/plans/route.ts`
- Test: `npx tsc --noEmit`

- [x] **Step 1:** Adicionar constante e helper `getPartnerPlatformFeePct(planSlug: string): number` em `src/lib/partner-plan.ts`:
  - Retornar `10.0` para `"basico"`.
  - Retornar `4.49` para `"premium"` ou `"cortesia"`.
- [x] **Step 2:** Expor `platformFeePct` no retorno do hook `usePartnerPlan()` em `src/hooks/usePartnerPlan.ts` e na rota `/api/partner/plans`.
- [x] **Step 3:** Executar `npx tsc --noEmit` e conferir tipos.

---

### Task 2: Atualização na Rota de Pagamento (`/api/mercadopago/pay`)

**Files:**
- Modify: `app/api/mercadopago/pay/route.ts:296-346`
- Test: `npx tsc --noEmit`

- [x] **Step 1:** Identificar no backend se a OS é de Oferta ou Própria:
  - É oferta se `so.order_id` existir OU se `so.commission_percentage` foi explicitamente definido na criação da oferta (diferente de zero).
  - Se for serviço próprio do parceiro sem comissão prévia definida, buscar o plano ativo do parceiro através de `getEffectivePartnerPlan(db, partnerId)` e definir:
    - Básico: `commissionPct = 10.0`
    - Premium/Cortesia: `commissionPct = 4.49`
- [x] **Step 2:** Calcular `applicationFee` (comissão da AR Consertos) e `collector_id` (parceiro que recebe o líquido).
- [x] **Step 3:** Validar que requisições vindas do admin com método `credit_card` ou `debit_card` tokenizados sejam processadas corretamente mantendo a regra de autorização existente.
- [x] **Step 4:** Executar `npx tsc --noEmit`.

---

### Task 3: Criação do Componente `ServicePaymentDialog`

**Files:**
- Create: `src/components/ServicePaymentDialog.tsx`
- Test: `npx tsc --noEmit`

- [x] **Step 1:** Estruturar componente com modal shadcn Dialog, aceitando:
  - `serviceOrderId`, `serviceName`, `remainingAmount`, `totalAmount`, `isOffer`, `mode: "partner" | "admin"`, `clientHasAccount?: boolean`, `onPaid?: () => void`.
- [x] **Step 2:** Implementar aba **PIX**:
  - Botão "Gerar QR Code PIX".
  - Chamada a `/api/mercadopago/pay` com `paymentMethod: "pix"`.
  - Exibição de QR Code base64, botão Copia e Cola e checagem periódica/notificação de status.
- [x] **Step 3:** Implementar aba **Cartão por Aproximação (NFC)**:
  - Verificação se `typeof window !== 'undefined' && 'NDEFReader' in window`.
  - Se suportado: Instruções de aproximação com atalho para Point Tap / Carteira Digital (Google Pay/Apple Pay).
  - Se não suportado: Badge informativo alertando que o aparelho atual não possui leitor NFC ativo, sugerindo o app Mercado Pago ou PIX.
- [x] **Step 4:** Implementar aba **Cartão Manual (Inserir dados)** (prioritária no modo Admin):
  - Carregamento do SDK do Mercado Pago via `loadMpSdk`.
  - Campos: Número do Cartão, Nome no Cartão, Validade (MM/AA), CVV, CPF do Titular e Seleção de Parcelas (1x a 12x).
  - Criação do token do cartão via `mp.createCardToken` e envio para `/api/mercadopago/pay`.
- [x] **Step 5:** Implementar aba **Dinheiro / Manual** (para registro direto quando pago em notas).
- [x] **Step 6:** Exibir rodapé informativo da taxa de serviço:
  - Se Oferta: *"Taxa da Plataforma: comissão fixa da oferta (X%)"*.
  - Se Próprio: *"Taxa da Plataforma: 10% (Plano Básico) ou 4,49% (Plano Premium)"*, com link para upgrade de plano se o parceiro for Básico!
- [x] **Step 7:** Executar `npx tsc --noEmit`.

---

### Task 4: Integração na Tela de Serviço do Parceiro

**Files:**
- Modify: `app/parceiro/servicos/[orderId]/page.tsx`
- Test: `npx tsc --noEmit`

- [x] **Step 1:** Adicionar seção "Pagamento do Serviço" nos detalhes da OS:
  - Exibir valor total, valor pago e saldo a receber.
  - Se o cliente tiver conta (ordem vinculada ou cliente cadastrado): Alerta *"Cliente tem conta no sistema — ele pode pagar direto pelo app em 'Meu Histórico'"* + botão de copiar link de pagamento.
  - Botão de destaque **"Cobrar Cliente (PIX / NFC)"** abrindo o `ServicePaymentDialog` no modo `"partner"`.
- [x] **Step 2:** Exibir no card de cobrança o banner da taxa da plataforma (10% no Básico vs 4,49% no Premium).
- [x] **Step 3:** Executar `npx tsc --noEmit`.

---

### Task 5: Integração no Painel do Admin

**Files:**
- Modify: `app/private/pedidos/page.tsx`
- Modify: `app/private/parceiros/[id]/os/[orderId]/page.tsx`
- Test: `npx tsc --noEmit`

- [x] **Step 1:** Em `app/private/pedidos/page.tsx`, substituir o modal simples de pagamento de OS pelo `ServicePaymentDialog` com `mode="admin"`.
- [x] **Step 2:** Em `app/private/parceiros/[id]/os/[orderId]/page.tsx`, incluir o botão de cobrança com o `ServicePaymentDialog`.
- [x] **Step 3:** Garantir que no Admin todas as abas (PIX, Cartão Manual, Cartão Aproximação e Dinheiro) fiquem disponíveis.
- [x] **Step 4:** Executar `npx tsc --noEmit`.

---

### Task 6: Validação e Testes Finais

**Files:**
- Verify: Todos os arquivos alterados
- Create: `tests/pagamento-parceiro-taxas.spec.ts`
- Test: `npx tsc --noEmit` + `npx playwright test tests/pagamento-parceiro-taxas.spec.ts`

- [x] **Step 1:** Rodar `npx tsc --noEmit` para validação de tipagem estrita de todo o projeto. (Resultado: 0 erros).
- [x] **Step 2:** Testar fluxo de cálculo de comissões (10% Básico vs 4,49% Premium vs Oferta pré-definida). (Resultado: 9 testes passaram).
- [x] **Step 3:** Testar interface responsiva tanto no celular (parceiro) quanto no desktop (admin).

---

## Resumo dos Arquivos Modificados e Criados

| Arquivo | Ação | Descrição |
|---|---|---|
| `src/lib/partner-plan.ts` | Modificado | Helper `getPartnerPlatformFeePct` (10% Básico / 4,49% Premium/Cortesia) e tipagem `platformFeePct`. |
| `src/hooks/usePartnerPlan.ts` | Modificado | Exposição de `platformFeePct` no retorno do hook. |
| `app/api/partner/plans/route.ts` | Modificado | Exposição de `platformFeePct` na resposta da API. |
| `app/api/mercadopago/pay/route.ts` | Modificado | Cálculo inteligente de split: preserva comissão de ofertas e aplica 10% ou 4,49% conforme o plano em serviços próprios. |
| `src/components/ServicePaymentDialog.tsx` | Criado | Componente unificado com PIX (QR Code), Cartão por Aproximação (NFC), Cartão Manual (tokenização MP) e Dinheiro. |
| `app/parceiro/servicos/[orderId]/page.tsx` | Modificado | Card financeiro com Total/Pago/Restante, aviso de cliente com conta e botão "Cobrar Cliente (PIX / NFC)". |
| `app/private/pedidos/page.tsx` | Modificado | Substituição do modal simples de OS pelo `ServicePaymentDialog` no modo admin. |
| `app/private/parceiros/[id]/os/[orderId]/page.tsx` | Modificado | Inclusão do botão "Cobrar / Pagamento" e integração do `ServicePaymentDialog`. |
| `tests/pagamento-parceiro-taxas.spec.ts` | Criado | Testes automatizados Playwright para regras de taxas e split. |
