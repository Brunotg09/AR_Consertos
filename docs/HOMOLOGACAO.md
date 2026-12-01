# Homologação — como revisar e aplicar a migration de segurança

**Arquivo único:** `supabase/migrations/20261130043404_homologacao_segura.sql`
**Correção posterior (30/11):** `supabase/migrations/20261130222850_fix_get_service_net_total_service_role.sql` — aplicar **depois** do arquivo acima (ver seção 7)
**Testes de banco:** `supabase/tests/homologacao_segura_test.sql` (pgTAP)
**Criada por:** `supabase migration new homologacao_segura` (CLI)

> **Atualizado em 30/11:** o arquivo principal **foi aplicado** ao banco (confirmado
> pela guarda `P0001` que ele cria em `get_service_net_total`). A correção da
> **seção 7** continua **pendente de aplicação**. A aplicação é manual e sua.

---

## 1. Antes de qualquer coisa

1. **Backup** do banco (Supabase → Database → Backups, ou `pg_dump`).
2. **Janela de manutenção**: as triggers novas passam a rejeitar escritas que
   hoje são aceitas (ex.: OS nascendo paga). Se algum fluxo antigo depender
   disso, ele vai falhar — é o comportamento desejado, mas convém avisar.
3. **Revisor**: leia a migration inteira. Ela tem comentários por seção
   explicando o motivo de cada mudança.
4. **Não** rode `supabase db push` com o projeto principal linkado sem ter
   lido o diff. O arquivo foi feito para ser aplicado manualmente.

## 2. O que a migration faz

| Seção | Mudança | Risco se não aplicar |
| --- | --- | --- |
| 0 | **Pré-condição**: aborta se houver `mp_payment_id` duplicado | Nenhum dado é alterado |
| 2 | `partners` deixa de ser legível publicamente; view `active_partners_directory` | CPF/endereço/telefone expostos |
| 2 | RPCs de avaliação e métricas com colunas explícitas e guarda de dono | PII e economia do parceiro vazando |
| 3 | RPCs de 2FA, `is_admin()` com 2FA pendente, `is_partner()` sem `profiles.partner_id` | 2FA contornável por API; painel de parceiro forjável |
| 4 | Lock `FOR UPDATE`, índice único, guards de INSERT/UPDATE financeiros | Cobrança dupla, lost update, pagamento forjado |
| 4 | `so_sync_order_item` converte inglês→português | Escrita estourava o CHECK do item |
| 5 | Tabela `payment_intents` + RPCs de idempotência | Dupla cobrança no duplo clique |
| 6 | `process_mp_*` restritas a `service_role` | Estado de assinatura forjável |

### Pontos que exigem sua atenção

- **Pré-condição (Seção 0).** Se existir `mp_payment_id` duplicado em
  `payment_history`, a migration **aborta** informando quantos grupos estão
  duplicados. Reconcilie manualmente e reaplique. Nada é reparado sozinho.
- **`is_partner()` não usa mais `profiles.partner_id`.** Se alguém acessa o
  painel `/parceiro` apenas por esse campo, precisa ser migrado para
  `user_roles.partner_id`. Para descobrir quem seria afetado:

  ```sql
  SELECT pr.id, pr.partner_id
  FROM public.profiles pr
  WHERE pr.partner_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.partners p WHERE p.user_id = pr.id)
    AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = pr.id AND ur.partner_id IS NOT NULL);
  ```

- **Checkout passa a criar OS com `payment_status = 'pending'`.** O valor
  anterior (`'pago'`) violava o CHECK e derrubava o insert.

## 3. Aplicar

```bash
# 1) Backup feito? Então:
# 2) Aplicar o SQL no projeto desejado (SQL Editor do Supabase ou psql)
```

Após aplicar, confira os **smoke checks**:

```sql
-- Política pública de parceiros removida
SELECT COUNT(*) FROM pg_policies
WHERE schemaname='public' AND tablename='partners'
  AND policyname='public_read_active_partners';        -- esperado: 0

-- View segura existe com 4 colunas
SELECT string_agg(column_name, ',' ORDER BY column_name)
FROM information_schema.columns
WHERE table_schema='public' AND table_name='active_partners_directory';
-- esperado: categories,full_name,id,mp_connected

-- RPCs de webhook fechadas para o cliente
SELECT has_function_privilege(
  'authenticated',
  'public.process_mp_payment_webhook(text,text,text,numeric,jsonb)',
  'EXECUTE');                                          -- esperado: false

-- Tabela de intenções criada
SELECT to_regclass('public.payment_intents');          -- esperado: payment_intents
```

## 4. Rollback

A migration não apaga dados. Para reverter, é preciso desfazer os objetos
criados (não há script automático):

```sql
DROP VIEW IF EXISTS public.active_partners_directory;
DROP TABLE IF EXISTS public.payment_intents;
DROP TRIGGER IF EXISTS trg_guard_order_item_financial ON public.order_items;
DROP TRIGGER IF EXISTS trg_guard_so_payment_insert ON public.service_orders;
DROP TRIGGER IF EXISTS trg_guard_order_completion ON public.orders;
DROP TRIGGER IF EXISTS trg_block_direct_security_profile_change ON public.profiles;
DROP INDEX IF EXISTS public.ux_payment_history_mp_payment_id;
-- Recriar a policy pública de parceiros SOMENTE se for imprescindível:
-- CREATE POLICY "public_read_active_partners" ON public.partners FOR SELECT USING (active = true);
```

As funções substituídas (`is_admin`, `is_partner`, `apply_so_payment`,
`so_sync_order_item`, etc.) voltam ao comportamento anterior apenas
reaplicando as migrations antigas correspondentes.

## 5. Checklist de homologação (banco separado)

Rodar com **banco de homologação**, nunca no principal:

- [ ] Aplicar a migration e rodar `supabase test db` (47 asserções pgTAP)
- [ ] PIX: gerar QR, pagar, webhook credita uma única vez
- [ ] Cartão aprovado: crédito aplicado; `payment_intents.status = approved`
- [ ] Cartão em análise: UI mostra "em análise", **não** "aprovado"
- [ ] **Duplo clique** em Pagar: apenas UMA cobrança no MP
- [ ] Recarregar a página e clicar de novo: mesma cobrança (sem duplicar)
- [ ] Webhook com `ts/v1` válido: 200; assinatura adulterada: 401
- [ ] Derrubar a RPC de crédito: webhook devolve 500 e o MP reenvia
- [ ] Pagamento parcial: restante calculado por `amount_paid`
- [ ] Login com 2FA ativo: desafio exigido; API de admin bloqueada sem ele
- [ ] Ativar/desativar 2FA em Minha Conta funciona
- [ ] Login Google (OAuth): sessão persiste após o redirect
- [ ] Parceiro A não lê equipe/valores do parceiro B
- [ ] Cancelar assinatura: MP para de cobrar E o plano local muda
- [ ] Logo da garantia com URL externa é ignorado (sem SSRF)
- [ ] Backup e restauração testados

## 6. Fora desta entrega (continua bloqueando o go-live)

- Política de **reembolso / chargeback / inadimplência** — spec aprovada em
  `docs/superpowers/specs/2026-11-30-pagamentos-regras-negocio-design.md`
- Regra de **trial e transição promocional** — mesma spec (30 dias grátis +
  4×R$ 34,99 → R$ 49,99 a partir da 5ª)
- PWA, crons não financeiros, observabilidade, rate limit distribuído
- Revisão de release em ambiente limpo (as migrations antigas não eram
  versionadas; agora estão visíveis no Git)

## 7. Correção de 30/11 — guarda de `service_role` em `get_service_net_total`

**Arquivo:** `supabase/migrations/20261130222850_fix_get_service_net_total_service_role.sql`
**(idempotente, aplicar DEPOIS do arquivo principal)**

**Sintoma:** com a seção 3 aplicada, `GET /api/partner/service-team` passou a
retornar **500** (`P0001: Não autorizado a ler o valor deste serviço`) — a equipe
nunca carregava na página da OS, nem para o dono.

**Causa:** a função lia só o setting individual `request.jwt.claim.role`, que o
PostgREST deste projeto **não expõe**; sob `service_role` o valor era `''` e a
função tratava o servidor como cliente anônimo (`auth.uid()` nulo) e rejeitava.
Confirmado com probe direto na API usando a chave de serviço.

**Correção:** `COALESCE(auth.role(), current_user)` — mesmo padrão das guardas
irmãs (`apply_so_payment`, `register_so_payment`, `credit_order_item_payment`),
que já funcionam sob `service_role` (`auth.role()` resolve o papel tanto do
setting individual quanto do JSON `request.jwt.claims`). A guarda de
dono/aceitador/membro continua valendo para clientes autenticados.

**Aplicar:**

```bash
# SQL Editor do Supabase (ou psql), após a migration principal
```

**Smoke checks:**

```sql
-- Deve conter a guarda nova
SELECT pg_get_functiondef('public.get_service_net_total(uuid)'::regprocedure);
-- esperado: COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
```

1. Abrir uma OS no portal do parceiro → equipe carrega, sem toast
   "Não foi possível carregar a equipe".
2. Checkout PIX/cartão em teste → sem 500 "Não foi possível iniciar o pagamento"
   (correção de código em `app/api/mercadopago/pay/route.ts`: a intenção passou
   a ser criada com o client da **sessão**, como a RPC `acquire_payment_intent`
   foi desenhada — ela exige `auth.uid()`).

**Rollback:** reaplicar a seção 3 do arquivo principal
(`20261130043404_homologacao_segura.sql`, linhas 95–137).
