# 🛡️ Relatório de Auditoria de Segurança — AR Consertos

> **Data da Auditoria:** 07 de Novembro de 2026  
> **Status Geral:** 🟢 **Vulnerabilidades Corrigidas no Código & Migration de Banco Gerada**  
> **Escopo:** Código-fonte Next.js / TypeScript, Rotas de API, Políticas RLS do Supabase, Triggers, Fluxos de Pagamento (Mercado Pago), Autenticação / 2FA, Histórico Git e Dependências.

---

## 📊 1. Sumário de Execução e Status de Correções

| Item | Severidade | Vulnerabilidade | Status | Arquivo / Mecanismo de Correção |
|---|:---:|---|:---:|---|
| **2.1** | **Crítica** | Manipulação de estoque via RPCs | ✅ **Concluído** | `supabase/migrations/20261107000001_security_fixes_patch.sql` |
| **2.2** | **Crítica** | Migration 20261014 pendente no banco | ⏳ **Pendente no DB** | Script consolidado pronto no repositório para rodar no Supabase |
| **2.3** | **Crítica** | Histórico Git com arquivos `.env` | ⚠️ **Ação do Usuário** | Requer rotação de credenciais de produção e limpeza local |
| **3.1** | **Alta** | Bypass de 2FA via update direto no Supabase | ✅ **Concluído** | `verify-2fa/route.ts` + `verificar-email/page.tsx` + Trigger de DB |
| **3.2** | **Alta** | Manipulação de preços em compras em dinheiro | ✅ **Concluído** | Trigger `trg_enforce_order_item_price` na migration |
| **3.3** | **Alta** | RLS permissivo em `orders` (UPDATE/DELETE) | ✅ **Concluído** | Drop `delete_own_orders` + trigger `block_sensitive_order_updates` |
| **3.4** | **Alta** | Ausência de `state` (OAuth CSRF) Mercado Pago | ✅ **Concluído** | `connect/route.ts` + `callback/route.ts` com cookie HttpOnly |
| **3.5** | **Alta** | IDOR e vazamento de admin em `/notifications/event` | ✅ **Concluído** | `notify-server.ts` (usa `user_roles`) + validação de posse na rota |
| **4.1** | **Média** | Dependências NPM desatualizadas (`npm audit`) | 🔄 **Em Correção** | Execução de `npm audit fix` |
| **4.2** | **Média** | Vazamento de payload interno do gateway (`detail`) | ✅ **Concluído** | `app/api/mercadopago/pay/route.ts` (sanitizado) |
| **4.3** | **Média** | Open Redirect via URL relativa (`//`) | ✅ **Concluído** | `login/page.tsx` e `auth/callback/route.ts` |
| **4.4** | **Média** | Cache de dados do Supabase e API no Service Worker | ✅ **Concluído** | `next.config.js` (removido cache de dados privados) |
| **4.5** | **Média** | XSS em tags `<script type="application/ld+json">` | ✅ **Concluído** | Sanitização com `\u003c` em `produto` e `servico` |

---

## 🚨 2. Vulnerabilidades Críticas (P1)

### [x] 2.1 Manipulação Irrestrita de Estoque via RPCs (`managed_decrement_stock`, `managed_increment_stock`, `release_stock`)
- **Status:** ✅ **CONCLUÍDO (Migration Gerada)**
- **Arquivo de Correção:** [`supabase/migrations/20261107000001_security_fixes_patch.sql`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/supabase/migrations/20261107000001_security_fixes_patch.sql)
- **Correção Aplicada:**
  - Revogado o privilégio de execução pública (`REVOKE EXECUTE ... FROM PUBLIC, anon`).
  - Adicionadas verificações defensivas internas (`is_admin()` ou `service_role`/`postgres`).
  - Chamadas diretas de clientes anônimos ou sem privilégio agora sofrem rollback automático com exceção de segurança.

---

### [ ] 2.2 Migration de Hardening de Segurança Pendente no Banco de Produção
- **Status:** ⏳ **PENDENTE DE EXECUÇÃO NO SUPABASE**
- **Arquivos:**
  - [`supabase/migrations/20261014000001_security_hardening.sql`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/supabase/migrations/20261014000001_security_hardening.sql)
  - [`supabase/migrations/20261107000001_security_fixes_patch.sql`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/supabase/migrations/20261107000001_security_fixes_patch.sql)
- **Ação Necessária:**
  Abra o **SQL Editor** no painel do Supabase e execute o conteúdo das duas migrations acima. Elas são idempotentes (podem ser executadas com segurança).

---

### [ ] 2.3 Histórico do Git Contendo Commits com Arquivos `.env`
- **Status:** ⚠️ **AÇÃO RECOMENDADA DO USUÁRIO**
- **Ação:**
  1. Como o arquivo `.env` esteve presente em commits anteriores, **rotacione** as chaves ativas (principalmente `SUPABASE_SERVICE_ROLE_KEY` e credenciais de produção do Mercado Pago).
  2. Para limpar o histórico local antes de subir para um repositório público:
     ```powershell
     # No diretório AR_Consertos-main:
     git filter-branch --force --index-filter "git rm --cached --ignore-unmatch .env" --prune-empty --tag-name-filter cat -- --all
     ```

---

## ⚠️ 3. Vulnerabilidades de Alta Severidade (P2)

### [x] 3.1 Bypass de Autenticação em Dois Fatores (2FA) via Supabase Client
- **Status:** ✅ **CONCLUÍDO NO CÓDIGO E MIGRATION**
- **Arquivos Modificados:**
  - [`app/api/auth/verify-2fa/route.ts`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/auth/verify-2fa/route.ts)
  - [`app/auth/verificar-email/page.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/auth/verificar-email/page.tsx)
  - Trigger no banco: `trg_block_direct_2fa_profile_change` na migration `20261107000001`.
- **Correção Aplicada:**
  - A rota `/api/auth/verify-2fa` agora valida o código OTP no backend e atualiza `profiles.two_fa_verified_at` usando credenciais restritas de `service_role`.
  - Uma trigger de banco de dados bloqueia qualquer tentativa de cliente de alterar manualmente `two_fa_verified_at` ou `email_2fa_enabled` via console ou chamadas diretas.

---

### [x] 3.2 Manipulação de Preços e Valores em Pedidos com Pagamento em Dinheiro/Presencial
- **Status:** ✅ **CONCLUÍDO (Migration Gerada)**
- **Arquivo de Correção:** [`supabase/migrations/20261107000001_security_fixes_patch.sql`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/supabase/migrations/20261107000001_security_fixes_patch.sql)
- **Correção Aplicada:**
  - Criada a trigger `trg_enforce_order_item_price` que roda `BEFORE INSERT OR UPDATE ON order_items`.
  - Ao inserir um item de produto, o banco substitui compulsoriamente o preço enviado pelo cliente pelo preço oficial e autoritativo da tabela `products`, impedindo pedidos fraudulentos de R$ 1,00.

---

### [x] 3.3 RLS Excessivamente Permissivo em `orders` (UPDATE e DELETE pelo Cliente)
- **Status:** ✅ **CONCLUÍDO (Migration Gerada)**
- **Arquivo de Correção:** [`supabase/migrations/20261107000001_security_fixes_patch.sql`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/supabase/migrations/20261107000001_security_fixes_patch.sql)
- **Correção Aplicada:**
  - Removida a policy `delete_own_orders` (clientes não podem apagar registros de pedidos).
  - Adicionada a trigger `trg_block_sensitive_order_updates` para impedir que clientes alterem colunas sensíveis como `user_id`, `total`, `mp_payment_id` e `partner_id`.

---

### [x] 3.4 Ausência de Parâmetro `state` no OAuth do Mercado Pago (OAuth Login CSRF)
- **Status:** ✅ **CONCLUÍDO NO CÓDIGO**
- **Arquivos Modificados:**
  - [`app/api/mercadopago/connect/route.ts`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/mercadopago/connect/route.ts)
  - [`app/api/mercadopago/callback/route.ts`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/mercadopago/callback/route.ts)
- **Correção Aplicada:**
  - `/connect` agora gera um token criptográfico aleatório (`crypto.randomUUID()`), grava em cookie `HttpOnly` com validade de 10 minutos e o envia ao Mercado Pago no parâmetro `state`.
  - `/callback` valida a correspondência exata do `state` antes de aceitar o `code` e associar os tokens bancários, bloqueando ataques de OAuth CSRF.

---

### [x] 3.5 IDOR e Falha de Autorização na Notificação de Eventos (`/api/notifications/event`)
- **Status:** ✅ **CONCLUÍDO NO CÓDIGO**
- **Arquivos Modificados:**
  - [`app/api/notifications/event/route.ts`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/notifications/event/route.ts)
  - [`src/lib/notify-server.ts`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/src/lib/notify-server.ts)
- **Correção Aplicada:**
  - A rota agora valida se o usuário autenticado é de fato o proprietário do pedido, o técnico designado, o parceiro responsável ou um administrador antes de acionar qualquer notificação.
  - O utilitário `notify-server.ts` agora consulta exclusivamente a tabela `user_roles` com `role = 'admin'` (eliminando o vazamento de notificações para clientes com registro em `user_private`).

---

## 🔍 4. Vulnerabilidades Médias e Baixas (P3 / P4)

### [ ] 4.1 Vulnerabilidades Conhecidas em Dependências NPM (`npm audit`)
- **Status:** 🔄 **PROCESSO DISPARADO VIA NPM**
- **Ação:** Monitoramento e aplicação de `npm audit fix` para atualizar pacotes vulneráveis.

---

### [x] 4.2 Vazamento de Objeto Interno do Gateway em Pagamento Rejeitado
- **Status:** ✅ **CONCLUÍDO NO CÓDIGO**
- **Arquivo Modificado:** [`app/api/mercadopago/pay/route.ts`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/mercadopago/pay/route.ts#L346)
- **Correção Aplicada:** Removida a chave `{ detail: payment }` da resposta de erro HTTP 400. Apenas mensagens seguras de erro são retornadas ao cliente.

---

### [x] 4.3 Open Redirect via Protocol-Relative URL (`//`)
- **Status:** ✅ **CONCLUÍDO NO CÓDIGO**
- **Arquivos Modificados:**
  - [`app/login/page.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/login/page.tsx)
  - [`app/auth/callback/route.ts`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/auth/callback/route.ts)
- **Correção Aplicada:** Incluída a validação rigorosa `!rawRedirect.startsWith("//") && !rawRedirect.includes("\\")` para impedir redirecionamentos externos via URLs relativas de protocolo.

---

### [x] 4.4 Cache de Respostas do Supabase e API no Service Worker do PWA
- **Status:** ✅ **CONCLUÍDO NO CÓDIGO**
- **Arquivo Modificado:** [`next.config.js`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/next.config.js)
- **Correção Aplicada:** Removidas as regras de cache em tempo de execução para `https://*.supabase.co/*` e `/api/*`. Apenas assets estáticos públicos (imagens, fontes, css, js) permanecem em cache.

---

### [x] 4.5 Content Security Policy e XSS em Tags de Dados Estruturados (JSON-LD)
- **Status:** ✅ **CONCLUÍDO NO CÓDIGO**
- **Arquivos Modificados:**
  - [`app/produto/[...slug]/page.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/produto/[...slug]/page.tsx)
  - [`app/servico/[...slug]/page.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/servico/[...slug]/page.tsx)
- **Correção Aplicada:** Inserido escape de caracteres `<` com `\u003c` nas strings JSON-LD inseridas via `dangerouslySetInnerHTML`, evitando o fechamento indevido da tag `<script>` por caracteres em dados vindos do banco de dados.

---

## 📌 5. Resumo do que falta rodar no Banco de Dados

Para ativar todas as proteções no banco de dados Supabase:
1. Acesse o **Supabase Dashboard** do projeto.
2. Abra o menu **SQL Editor**.
3. Execute o script da migration existente:
   👉 [`AR_Consertos-main/supabase/migrations/20261014000001_security_hardening.sql`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/supabase/migrations/20261014000001_security_hardening.sql)
4. Execute o novo script de patch gerado:
   👉 [`AR_Consertos-main/supabase/migrations/20261107000001_security_fixes_patch.sql`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/supabase/migrations/20261107000001_security_fixes_patch.sql)
