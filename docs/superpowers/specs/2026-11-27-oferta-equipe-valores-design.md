# Design: Oferta v2 + Equipe e Valores (Equipe/Divisão de Valores) — AR Consertos

**Data:** 2026-11-27
**Status:** Design aprovado (mockup interativo aprovado pelo usuário)
**Mockup de referência:** `docs/superpowers/mockups/oferta-equipe.html` (versão no repo) — `mockups/oferta-equipe.html` (workspace raiz)
**Depende de:** Supabase (migration + RPCs), Mercado Pago (split de pagamento)

---

## 1. Resumo das decisões (aprovadas)

| # | Decisão |
|---|---------|
| 1 | **Oferta ≠ ficha**: fluxo separado. Oferta **não conta** no limite de fichas do plano e o contador "X/Y serviços ativos" **não soma** oferta como ficha. |
| 2 | **Destino da oferta**: o admin pode marcar **um, vários parceiros específicos** ou **todos da categoria** (corrida). |
| 3 | **Equipe e Valores**: quem aceitou a oferta (ou criou a ficha) é o **dono**. Ele adiciona pessoas e define **quanto cada uma recebe** de (total − comissão). Sobra é dele. |
| 4 | **Admin edita tudo, sempre** — valor, comissão, tempo, destino, tipo de OS e equipe, mesmo depois de aceita. |
| 5 | **Validação**: soma dos valores definidos **não pode passar de (total − comissão)** — bloqueia o save. |
| 6 | **Quem pode ser adicionado**: qualquer **parceiro ativo**, respeitando o **limite de afiliados do plano** (Básico = 1). |
| 7 | **Só notificação**: o adicionado **não precisa aceitar**. Recebe notificação e vê o serviço na lista dele. |
| 8 | **Vale pra oferta E ficha**: mesmo sistema nos dois — o afiliado da ficha passa a ser "pessoa com valor". |
| 9 | **Admin pode tudo**: adiciona, remove e ajusta valores em qualquer equipe, a qualquer momento. |
| 10 | **Onde mexe**: seção **"Equipe e Valores"** na página de detalhe do serviço. |
| 11 | **Pagamento**: **tenta split real no MP** se todos tiverem MP conectado; senão **só registro interno** (dono repassa por fora). |
| 12 | **3 tipos de OS na oferta** (admin escolhe na criação): **AR Consertos** (travada na marca, liberada sem plano) / **do parceiro** (template dele) / **sem OS** (parceiro cria depois — **sempre a OS dele**). |
| 13 | **OS do parceiro sem plano = básica** (só o básico). **Com plano** (Premium/Cortesia) = **personalizada** com marcações de conclusão — sem ser igual à da AR. |
| 14 | **Garantia segue o plano**: Premium/Cortesia → pode gerar. Sem plano → sem garantia (como hoje). |
| 15 | **Migração livre**: banco só tem dados de teste — pode reestruturar `afiliado_partner_ids` sem drama. |

---

## 2. Modelo de dados

### 2.1 Nova tabela `service_team_members`

Unifica "afiliado da ficha" e "equipe da oferta" numa coisa só, com valor por pessoa.

```sql
CREATE TABLE public.service_team_members (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- exatamente um dos dois preenchido (ficha OU OS)
  ficha_id         uuid REFERENCES public.partner_fichas(id) ON DELETE CASCADE,
  service_order_id uuid REFERENCES public.service_orders(id) ON DELETE CASCADE,
  partner_id       uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  role             text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  value            numeric(12,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  added_by         uuid REFERENCES auth.users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT one_target CHECK ((ficha_id IS NULL) <> (service_order_id IS NULL)),
  UNIQUE (ficha_id, partner_id),
  UNIQUE (service_order_id, partner_id)
);

-- no máximo 1 dono por equipe
CREATE UNIQUE INDEX uniq_team_owner_ficha
  ON service_team_members(ficha_id) WHERE role = 'owner' AND ficha_id IS NOT NULL;
CREATE UNIQUE INDEX uniq_team_owner_so
  ON service_team_members(service_order_id) WHERE role = 'owner' AND service_order_id IS NOT NULL;

CREATE INDEX idx_stm_ficha ON service_team_members(ficha_id);
CREATE INDEX idx_stm_so    ON service_team_members(service_order_id);
CREATE INDEX idx_stm_member ON service_team_members(partner_id);
```

**Regras de vinculação (precedência):**
- Serviço tem ficha (criado pelo parceiro) → equipe vincula ao **`ficha_id`**.
- Oferta aceita (sem ficha) → equipe vincula ao **`service_order_id`**.
- Na prática: `ficha_id` se existir ficha ligada à OS, senão `service_order_id`.

**Linha `owner`:** criada automaticamente (lazy) na primeira carga/salvamento da equipe. Valor do dono:
`owner_value = líquido − Σ membros` (automático por padrão). O admin pode sobrescrever o valor do dono.

**Invariante (validado em RPC):**
```
valor_dono + Σ valores_membros ≤ líquido   onde líquido = total × (1 − comissão/100)
```
Qualquer saldo não alocado **cai no dono** no pagamento (ele é o receiver padrão do MP).

### 2.2 Tipo de OS na oferta — `service_orders`

```sql
ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS os_type text NOT NULL DEFAULT 'ar_consertos'
  CHECK (os_type IN ('ar_consertos', 'partner', 'none'));
```

- `ar_consertos` — PDF com marca AR. **Travada**: nem o parceiro nem o admin mudam a marca depois que o documento existe. Liberada sem plano.
- `partner` — marca/template do parceiro. Sem plano → básica. Com plano → personalizada + checklist de conclusão.
- `none` — sem documento; o parceiro pode criar depois e **sempre sai a OS dele**.

### 2.3 Remover sistema antigo de afiliados

Como só há dados de teste:

```sql
DROP TRIGGER IF EXISTS trg_validate_afiliados_limit ON public.partner_fichas;
DROP FUNCTION IF EXISTS public.validate_afiliados_limit();
ALTER TABLE public.partner_fichas DROP COLUMN IF EXISTS afiliado_partner_ids;
-- (remover também has_afiliacao se não for usado em mais nada — verificar antes)
```

Os limites passam a ser validados pelo novo RPC `save_service_team` (seção 3.3).

### 2.4 RLS

- SELECT: admin **ou** dono da ficha/OS **ou** o próprio `partner_id` (adicionado vê a equipe).
- INSERT/UPDATE/DELETE: só via RPC `SECURITY DEFINER` (que valida dono/admin e limites) — sem escrita direta do cliente.

### 2.5 Migration completa (SQL pronto pra rodar no SQL Editor)

Arquivo: `supabase/migrations/20261127000001_service_team_and_offer_v2.sql`

```sql
-- ============================================================
-- MIGRATION: Oferta v2 (destino multi + os_type) + Equipe e Valores
-- Data: 2026-11-27
-- ============================================================

-- ------------------------------------------------------------
-- 1) Tabela de equipe (unifica afiliado da ficha e equipe da oferta)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_team_members (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ficha_id         uuid REFERENCES public.partner_fichas(id) ON DELETE CASCADE,
  service_order_id uuid REFERENCES public.service_orders(id) ON DELETE CASCADE,
  partner_id       uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  role             text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  value            numeric(12,2) NOT NULL DEFAULT 0 CHECK (value >= 0),
  added_by         uuid REFERENCES auth.users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stm_one_target CHECK ((ficha_id IS NULL) <> (service_order_id IS NULL)),
  UNIQUE (ficha_id, partner_id),
  UNIQUE (service_order_id, partner_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_stm_owner_ficha
  ON public.service_team_members(ficha_id)
  WHERE role = 'owner' AND ficha_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_stm_owner_so
  ON public.service_team_members(service_order_id)
  WHERE role = 'owner' AND service_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_stm_ficha  ON public.service_team_members(ficha_id);
CREATE INDEX IF NOT EXISTS idx_stm_so     ON public.service_team_members(service_order_id);
CREATE INDEX IF NOT EXISTS idx_stm_member ON public.service_team_members(partner_id);

ALTER TABLE public.service_team_members ENABLE ROW LEVEL SECURITY;

-- Leitura: admin, dono da equipe ou o próprio membro
DROP POLICY IF EXISTS "stm_select" ON public.service_team_members;
CREATE POLICY "stm_select" ON public.service_team_members
  FOR SELECT USING (
    public.is_admin()
    OR partner_id = (SELECT p.id FROM public.partners p
                      WHERE p.user_id = auth.uid() LIMIT 1)
    OR EXISTS (
      SELECT 1 FROM public.partner_fichas f
      WHERE f.id = service_team_members.ficha_id
        AND f.partner_id = (SELECT p.id FROM public.partners p
                             WHERE p.user_id = auth.uid() LIMIT 1)
    )
    OR EXISTS (
      SELECT 1 FROM public.service_orders so
      WHERE so.id = service_team_members.service_order_id
        AND (so.partner_id = (SELECT p.id FROM public.partners p
                                WHERE p.user_id = auth.uid() LIMIT 1)
             OR so.accepted_by = (SELECT p.id FROM public.partners p
                                    WHERE p.user_id = auth.uid() LIMIT 1))
    )
  );

-- Escrita: SOMENTE via RPC SECURITY DEFINER (sem policy de escrita)
-- ------------------------------------------------------------
-- 2) Tipo de OS na oferta
-- ------------------------------------------------------------
ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS os_type text NOT NULL DEFAULT 'ar_consertos';
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'service_orders_os_type_check'
      AND conrelid = 'public.service_orders'::regclass
  ) THEN
    ALTER TABLE public.service_orders
      ADD CONSTRAINT service_orders_os_type_check
      CHECK (os_type IN ('ar_consertos', 'partner', 'none'));
  END IF;
END $$;

-- ------------------------------------------------------------
-- 3) Tipo de notificação novo
-- ------------------------------------------------------------
ALTER TABLE public.partner_notifications DROP CONSTRAINT IF EXISTS partner_notifications_type_check;
ALTER TABLE public.partner_notifications
  ADD CONSTRAINT partner_notifications_type_check
  CHECK (type IN (
    'service_offer', 'offer_accepted', 'offer_expired',
    'service_update', 'payment_registered', 'rating_received',
    'team_added', 'team_removed'
  ));

-- ------------------------------------------------------------
-- 4) Helper: plano efetivo do dono (max_afiliados_per_ficha)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_partner_max_afiliados(p_partner_id uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT COALESCE(pp.max_afiliados_per_ficha, 1)
  FROM public.partner_subscriptions ps
  JOIN public.partner_plans pp ON pp.id = ps.plan_id
  WHERE ps.partner_id = p_partner_id AND ps.status = 'active'
  ORDER BY ps.created_at DESC
  LIMIT 1;
$$;

-- ------------------------------------------------------------
-- 5) Helper: líquido da OS (total − comissão)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_service_net_total(p_so_id uuid)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_total numeric;
  v_comm numeric;
BEGIN
  SELECT COALESCE(so.total, so.amount_paid, 0),
         COALESCE(so.commission_percentage, 0)
    INTO v_total, v_comm
  FROM public.service_orders so
  WHERE so.id = p_so_id;

  IF v_total IS NULL THEN RETURN 0; END IF;
  RETURN round(v_total * (1 - (v_comm / 100.0)), 2);
END;
$$;

-- ------------------------------------------------------------
-- 6) save_service_team — dono/admin salva equipe e valores
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_service_team(
  p_ficha_id uuid DEFAULT NULL,
  p_service_order_id uuid DEFAULT NULL,
  p_members jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_owner uuid;
  v_total numeric;
  v_comm numeric;
  v_net numeric;
  v_max int;
  v_count int;
  v_sum numeric := 0;
  v_owner_value numeric := 0;
  v_new_ids uuid[] := '{}';
  v_old_ids uuid[] := '{}';
  m jsonb;
  v_partner uuid;
  v_val numeric;
  v_is_owner boolean;
  v_uid uuid := auth.uid();
BEGIN
  IF (p_ficha_id IS NULL) = (p_service_order_id IS NULL) THEN
    RAISE EXCEPTION 'Informe exatamente um alvo: ficha ou OS';
  END IF;

  IF p_ficha_id IS NOT NULL THEN
    SELECT f.partner_id INTO v_owner FROM public.partner_fichas f WHERE f.id = p_ficha_id;
    IF v_owner IS NULL THEN RAISE EXCEPTION 'Ficha não encontrada'; END IF;
    SELECT COALESCE(f.partner_value, 0), COALESCE(f.commission_percentage, 0)
      INTO v_total, v_comm FROM public.partner_fichas f WHERE f.id = p_ficha_id;
  ELSE
    SELECT COALESCE(so.partner_id, so.accepted_by) INTO v_owner
      FROM public.service_orders so WHERE so.id = p_service_order_id;
    IF v_owner IS NULL THEN RAISE EXCEPTION 'OS não encontrada'; END IF;
    SELECT COALESCE(so.total, so.amount_paid, 0), COALESCE(so.commission_percentage, 0)
      INTO v_total, v_comm FROM public.service_orders so WHERE so.id = p_service_order_id;
  END IF;

  IF NOT public.is_admin() THEN
    -- chamador precisa ser o dono
    IF v_owner <> (SELECT p.id FROM public.partners p WHERE p.user_id = v_uid LIMIT 1) THEN
      RAISE EXCEPTION 'Apenas o dono ou admin pode editar a equipe';
    END IF;
  END IF;

  v_net := round(v_total * (1 - (v_comm / 100.0)), 2);

  -- valida formato dos membros
  IF p_members IS NULL OR jsonb_typeof(p_members) <> 'array' THEN
    RAISE EXCEPTION 'p_members deve ser um array';
  END IF;

  FOR m IN SELECT * FROM jsonb_array_elements(p_members) LOOP
    v_partner := (m->>'partner_id')::uuid;
    v_val := COALESCE((m->>'value')::numeric, 0);
    v_is_owner := COALESCE((m->>'role') = 'owner', false);

    IF v_partner IS NULL THEN RAISE EXCEPTION 'partner_id inválido'; END IF;
    IF v_val < 0 THEN RAISE EXCEPTION 'Valor não pode ser negativo'; END IF;

    IF NOT EXISTS (SELECT 1 FROM public.partners p WHERE p.id = v_partner AND p.active) THEN
      RAISE EXCEPTION 'Parceiro % não está ativo', v_partner;
    END IF;

    IF v_is_owner THEN
      v_owner_value := v_val;
    ELSE
      v_count := v_count + 1;
      v_sum := v_sum + v_val;
    END IF;
  END LOOP;

  IF v_count = 0 AND v_owner_value = 0 THEN
    RAISE EXCEPTION 'Equipe precisa ter o dono';
  END IF;

  -- limite do plano do dono
  v_max := public.get_partner_max_afiliados(v_owner);
  IF v_max >= 0 AND v_count > v_max THEN
    RAISE EXCEPTION 'Limite do plano atingido: máximo de % pessoa(s) na equipe', v_max;
  END IF;

  -- soma não pode passar do líquido
  IF (v_sum + v_owner_value) > v_net + 0.001 THEN
    RAISE EXCEPTION 'Soma dos valores (R$ %) passa do líquido (R$ %)',
      round(v_sum + v_owner_value, 2), v_net;
  END IF;

  -- quem já estava na equipe (pra notificar só os novos)
  SELECT COALESCE(array_agg(partner_id), '{}')
    INTO v_old_ids
  FROM public.service_team_members
  WHERE (ficha_id = p_ficha_id AND p_ficha_id IS NOT NULL)
     OR (service_order_id = p_service_order_id AND p_service_order_id IS NOT NULL);

  -- replace da equipe
  DELETE FROM public.service_team_members
  WHERE (ficha_id = p_ficha_id AND p_ficha_id IS NOT NULL)
     OR (service_order_id = p_service_order_id AND p_service_order_id IS NOT NULL);

  FOR m IN SELECT * FROM jsonb_array_elements(p_members) LOOP
    v_partner := (m->>'partner_id')::uuid;
    v_val := COALESCE((m->>'value')::numeric, 0);
    v_is_owner := COALESCE((m->>'role') = 'owner', false);

    INSERT INTO public.service_team_members
      (ficha_id, service_order_id, partner_id, role, value, added_by)
    VALUES (
      p_ficha_id,
      CASE WHEN p_ficha_id IS NULL THEN p_service_order_id ELSE NULL END,
      v_partner,
      CASE WHEN v_is_owner THEN 'owner' ELSE 'member' END,
      v_val,
      v_uid
    );

    IF NOT v_is_owner AND NOT (v_partner = ANY(v_old_ids)) THEN
      v_new_ids := array_append(v_new_ids, v_partner);
    END IF;
  END LOOP;

  -- notifica os novos membros (só notifica, sem precisar aceitar)
  IF array_length(v_new_ids, 1) IS NOT NULL THEN
    INSERT INTO public.partner_notifications
      (partner_id, type, title, message, service_order_id, data)
    SELECT
      unnest(v_new_ids),
      'team_added',
      'Você foi adicionado a um serviço',
      'Você foi adicionado à equipe de um serviço com o valor definido. Confira o serviço na sua lista.',
      p_service_order_id,
      jsonb_build_object('value', v_val, 'added_by', v_owner);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'net_total', v_net,
    'owner_value', v_owner_value,
    'members_total', round(v_sum, 2),
    'max_members', v_max
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_service_team(uuid, uuid, jsonb) TO authenticated;

-- ------------------------------------------------------------
-- 7) create_service_offer — destino multi + os_type
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_service_offer(
  p_service_order_id uuid,
  p_category text,
  p_commission_percentage numeric,
  p_expiration_hours integer,
  p_partner_ids uuid[] DEFAULT NULL,
  p_os_type text DEFAULT 'ar_consertos'
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_partner_ids uuid[];
  v_total numeric;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem criar ofertas';
  END IF;

  IF p_category NOT IN ('Ar Condicionado', 'Geladeira', 'Máquina de Lavar', 'TV/Monitor', 'Outros') THEN
    RAISE EXCEPTION 'Categoria inválida';
  END IF;

  IF p_commission_percentage < 0 OR p_commission_percentage > 100 THEN
    RAISE EXCEPTION 'Comissão deve estar entre 0 e 100';
  END IF;

  IF p_expiration_hours IS NULL OR p_expiration_hours <= 0 THEN
    RAISE EXCEPTION 'Tempo de oferta inválido';
  END IF;

  IF p_os_type NOT IN ('ar_consertos', 'partner', 'none') THEN
    RAISE EXCEPTION 'Tipo de OS inválido';
  END IF;

  SELECT COALESCE(total, amount_paid, 0) INTO v_total
  FROM public.service_orders WHERE id = p_service_order_id;

  IF v_total IS NULL THEN RAISE EXCEPTION 'OS não encontrada'; END IF;

  IF p_partner_ids IS NOT NULL AND array_length(p_partner_ids, 1) > 0 THEN
    -- destino específico: valida ativo + categoria
    IF EXISTS (
      SELECT 1 FROM unnest(p_partner_ids) x(id)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.partners p
        WHERE p.id = x.id AND p.active AND p_category = ANY(p.categories)
      )
    ) THEN
      RAISE EXCEPTION 'Um ou mais parceiros não estão ativos ou não têm a categoria %', p_category;
    END IF;
    v_partner_ids := p_partner_ids;
  ELSE
    SELECT array_agg(id) INTO v_partner_ids
    FROM public.partners
    WHERE active = true AND p_category = ANY(categories);
  END IF;

  IF v_partner_ids IS NULL OR array_length(v_partner_ids, 1) = 0 THEN
    RAISE EXCEPTION 'Nenhum parceiro ativo na categoria %', p_category;
  END IF;

  UPDATE public.service_orders SET
    status = 'offered',
    category = p_category,
    commission_percentage = p_commission_percentage,
    offered_to = v_partner_ids,
    offered_at = now(),
    offer_expires_at = now() + make_interval(hours => p_expiration_hours),
    os_type = p_os_type,
    updated_at = now()
  WHERE id = p_service_order_id
    AND status IN ('pending', 'expired', 'offered', 'cancelled');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OS não está disponível para oferta';
  END IF;

  INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id, data)
  SELECT
    unnest(v_partner_ids),
    'service_offer',
    'Novo serviço disponível!',
    p_category || ' — ' || p_expiration_hours || 'h para aceitar',
    p_service_order_id,
    jsonb_build_object(
      'commission', p_commission_percentage,
      'expires_in_hours', p_expiration_hours,
      'category', p_category,
      'os_type', p_os_type
    );

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_service_offer(uuid, text, numeric, integer, uuid[], text) TO authenticated;

-- ------------------------------------------------------------
-- 8) update_service_offer — admin edita tudo, sempre
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_service_offer(
  p_service_order_id uuid,
  p_category text,
  p_commission_percentage numeric,
  p_expiration_hours integer,
  p_partner_ids uuid[] DEFAULT NULL,
  p_os_type text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so public.service_orders%ROWTYPE;
  v_partner_ids uuid[];
  v_new_targets uuid[];
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Apenas administradores podem editar ofertas';
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OS não encontrada'; END IF;

  IF p_commission_percentage < 0 OR p_commission_percentage > 100 THEN
    RAISE EXCEPTION 'Comissão deve estar entre 0 e 100';
  END IF;

  IF p_expiration_hours IS NULL OR p_expiration_hours <= 0 THEN
    RAISE EXCEPTION 'Tempo de oferta inválido';
  END IF;

  IF p_os_type IS NOT NULL AND p_os_type NOT IN ('ar_consertos', 'partner', 'none') THEN
    RAISE EXCEPTION 'Tipo de OS inválido';
  END IF;

  -- destino
  IF p_partner_ids IS NOT NULL AND array_length(p_partner_ids, 1) > 0 THEN
    IF EXISTS (
      SELECT 1 FROM unnest(p_partner_ids) x(id)
      WHERE NOT EXISTS (
        SELECT 1 FROM public.partners p
        WHERE p.id = x.id AND p.active AND p_category = ANY(p.categories)
      )
    ) THEN
      RAISE EXCEPTION 'Um ou mais parceiros não estão ativos ou não têm a categoria %', p_category;
    END IF;
    v_partner_ids := p_partner_ids;
    v_new_targets := ARRAY(
      SELECT x.id FROM unnest(p_partner_ids) x(id)
      WHERE NOT (x.id = ANY(COALESCE(v_so.offered_to, '{}')))
    );
  ELSE
    v_partner_ids := v_so.offered_to;
  END IF;

  UPDATE public.service_orders SET
    category = p_category,
    commission_percentage = p_commission_percentage,
    offered_to = v_partner_ids,
    offer_expires_at = now() + make_interval(hours => p_expiration_hours),
    os_type = COALESCE(p_os_type, os_type),
    updated_at = now()
  WHERE id = p_service_order_id;

  -- notifica novos alvos (só enquanto a oferta está aberta)
  IF v_so.status = 'offered' AND v_new_targets IS NOT NULL
     AND array_length(v_new_targets, 1) IS NOT NULL THEN
    INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id, data)
    SELECT
      unnest(v_new_targets),
      'service_offer',
      'Novo serviço disponível!',
      p_category || ' — ' || p_expiration_hours || 'h para aceitar',
      p_service_order_id,
      jsonb_build_object(
        'commission', p_commission_percentage,
        'expires_in_hours', p_expiration_hours,
        'category', p_category,
        'os_type', COALESCE(p_os_type, v_so.os_type)
      );
  END IF;

  -- se já foi aceita e a comissão mudou, avisa o dono
  IF v_so.status <> 'offered'
     AND v_so.accepted_by IS NOT NULL
     AND v_so.commission_percentage IS DISTINCT FROM p_commission_percentage THEN
    INSERT INTO public.partner_notifications (partner_id, type, title, message, service_order_id, data)
    VALUES (
      v_so.accepted_by,
      'service_update',
      'Oferta atualizada pela administration',
      'A comissão desta oferta mudou para ' || p_commission_percentage || '%. Confira os valores da equipe.',
      p_service_order_id,
      jsonb_build_object('commission', p_commission_percentage)
    );
  END IF;

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_service_offer(uuid, text, numeric, integer, uuid[], text) TO authenticated;

-- ------------------------------------------------------------
-- 9) Remover sistema antigo de afiliados
-- ------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_validate_afiliados_limit ON public.partner_fichas;
DROP TRIGGER IF EXISTS validate_afiliados_limit ON public.partner_fichas;
DROP FUNCTION IF EXISTS public.validate_afiliados_limit();
ALTER TABLE public.partner_fichas DROP COLUMN IF EXISTS afiliado_partner_ids;

-- ============================================================
-- FIM
-- ============================================================
```

> ⚠️ **Antes de rodar**: conferir o nome real do trigger em `20261122000006_partner_limits_and_offers_fix.sql` (o `DROP TRIGGER IF EXISTS` acima cobre os 2 nomes possíveis). Depois do drop, ajustar `app/api/partner/fichas/route.ts`, `app/api/partner/service-orders/route.ts`, `src/lib/security.ts` e `src/lib/partner-api-helpers.ts` (remover `has_afiliacao`/`afiliado_partner_ids`) **antes** de validar o TypeScript.

---

## 3. Regras de negócio e RPCs

### 3.1 Oferta com destino + tipo de OS (migration altera a função)

```sql
CREATE OR REPLACE FUNCTION public.create_service_offer(
  p_service_order_id uuid,
  p_category text,
  p_commission_percentage numeric,
  p_expiration_hours integer,
  p_partner_ids uuid[] DEFAULT NULL,      -- NULL = todos da categoria
  p_os_type text DEFAULT 'ar_consertos'   -- 'ar_consertos' | 'partner' | 'none'
) RETURNS boolean ...
```

- Se `p_partner_ids` não for NULL: valida que cada ID é parceiro **ativo** e que `p_category = ANY(categories)`; notifica **só esses**.
- Se NULL: comportamento atual (todos da categoria).
- `os_type` gravado na OS.
- **Novo GRANT** para a assinatura atualizada.
- Re-oferta de cancelada (migration 20261125000001) continua valendo — recriar por cima preserva `os_type` se não informado.

### 3.2 `update_service_offer` (admin edita tudo, sempre)

```sql
public.update_service_offer(
  p_service_order_id uuid,
  p_category text,
  p_commission_percentage numeric,
  p_expiration_hours integer,
  p_partner_ids uuid[] DEFAULT NULL,
  p_os_type text DEFAULT NULL   -- NULL = não altera
) RETURNS boolean
```

- `is_admin()` obrigatório.
- **Enquanto a OS está `offered`**: edita tudo. Mudar destino → re-notifica os novos alvos (remove visual dos que saíram via `offered_to`).
- **Depois de aceita**: edita comissão/valores/equipe/`os_type`. Mudança de comissão ou valor total **recalcula o líquido** e **notifica o dono**.
- `os_type` só é alterável **enquanto o documento não foi gerado** (depois, travado — exceto `none` → parceiro cria a dele).

### 3.3 `save_service_team` (equipe + valores)

```sql
public.save_service_team(
  p_ficha_id uuid DEFAULT NULL,
  p_service_order_id uuid DEFAULT NULL,
  p_members jsonb  -- [{partner_id, role, value}, ...] — replace completo
) RETURNS jsonb   -- equipe salva
```

Validações (nesta ordem):
1. Chamador é **dono** (ficha.partner_id / OS.accepted_by||partner_id) **ou admin**.
2. Exatamente um alvo preenchido; a linha `owner` está sempre presente.
3. Contagem de `role='member'` ≤ `max_afiliados_per_ficha` do plano do dono (`-1` = ilimitado). **Vale pra oferta e ficha.**
4. Nenhum membro repetido; todo `partner_id` é parceiro **ativo**.
5. `Σ values ≤ líquido` — senão `RAISE EXCEPTION 'Soma dos valores passa do líquido'`.
6. Grava (replace), `updated_at = now()`.

**Notificações:** ao **adicionar** um membro → `partner_notifications` (`type = 'team_added'`, novo valor no CHECK constraint — ver 2.5 item 3). Remoção/ajuste de valor **sem** notificação (decisão: "só notifica, sem aceitar").

### 3.4 Contador de serviços ativos (correção)

`app/parceiro/servicos/page.tsx` — `activeCount` hoje soma qualquer OS `accepted` (inclusive oferta aceita, que não é ficha). Passa a contar apenas o que é ficha:

```ts
const activeCount = services.filter((s) =>
  ["accepted","in_progress","em_andamento","scheduled","aberta","agendada"].includes(s.status)
  && (s.is_ficha_only || s.ficha)   // OS de oferta (sem ficha) NÃO conta
).length;
```

> A validação de limite do plano (`check_ficha_limit`) já conta só `partner_fichas` — com isso, contador e limite passam a falar a mesma língua.

### 3.5 Convivência ficha ↔ OS (sem duplicar equipe)

Uma OS pode ter **duas** âncoras possíveis: a `partner_fichas` ligada (`partner_fichas.service_order_id`) e a própria OS. Regras:

| Situação | Âncora da equipe |
|---|---|
| Serviço criado pelo parceiro (ficha + OS no mesmo registro) | `ficha_id` |
| Oferta aceita (só OS, sem ficha) | `service_order_id` |
| Ficha convertida em OS depois (`convert-to-so`) | continua no `ficha_id` original |

Helper SQL usado nas queries (evita duplicar equipe):

```sql
-- resolve a âncora da equipe a partir de uma OS
SELECT COALESCE(f.id, so.id) AS anchor_id,
       CASE WHEN f.id IS NOT NULL THEN 'ficha' ELSE 'os' END AS anchor_type
FROM public.service_orders so
LEFT JOIN public.partner_fichas f ON f.service_order_id = so.id
WHERE so.id = $1;
```

> Conversão de ficha em OS **não move** as linhas da equipe — elas continuam apontando pro `ficha_id`, e o helper resolve corretamente.

### 3.6 Regra do "dono" por contexto

| Contexto | Dono (owner) |
|---|---|
| Ficha | `partner_fichas.partner_id` |
| Oferta aceita | `service_orders.accepted_by` |
| OS com `partner_id` (atribuição direta do admin) | `service_orders.partner_id` |

Se ambos `accepted_by` e `partner_id` estiverem preenchidos, **`accepted_by` tem precedência** (quem aceitou é o dono da equipe).

---

## 4. API (contratos)

### 4.1 `POST /api/partner/service-team` — salvar equipe

**Request**
```json
{
  "ficha_id": null,
  "service_order_id": "uuid-da-os",
  "members": [
    { "partner_id": "uuid-dono", "role": "owner", "value": 200 },
    { "partner_id": "uuid-membro", "role": "member", "value": 182.5 }
  ]
}
```

**Response 200**
```json
{
  "ok": true,
  "net_total": 382.5,
  "owner_value": 200,
  "members_total": 182.5,
  "max_members": 1
}
```

**Erros**
| HTTP | Mensagem | Causa |
|---|---|---|
| 400 | `Soma dos valores (R$ 382.50) passa do líquido (R$ 382.50)` | validação de soma |
| 400 | `Limite do plano atingido: máximo de 1 pessoa(s) na equipe` | `max_afiliados_per_ficha` |
| 400 | `Parceiro <id> não está ativo` | parceiro inativo |
| 403 | `Apenas o dono ou admin pode editar a equipe` | permissão |
| 404 | `OS não encontrada` / `Ficha não encontrada` | alvo inexistente |

> O front **também** bloqueia no cliente (barra verde/vermelha) — a validação do banco é a rede de segurança, não a única barreira.

### 4.2 `GET /api/partner/service-team?service_order_id=...` (ou `?ficha_id=...`)

**Response 200**
```json
{
  "owner": { "partner_id": "...", "name": "Carlos Silva", "value": 200, "mp_connected": true },
  "members": [
    { "partner_id": "...", "name": "Ana Paula", "value": 182.5, "mp_connected": false, "added_at": "2026-11-27T..." }
  ],
  "net_total": 382.5,
  "total": 450,
  "commission_percentage": 15,
  "max_members": 1,
  "can_edit": true
}
```

### 4.3 `POST /api/partner/os/generate` — PDF da OS do parceiro

**Request**: `{ "service_order_id": "uuid", "preview": false }`

**Regras de autorização (server-side, não só UI):**
- `os_type = 'ar_consertos'` → gera PDF **da AR** (marca AR travada, template básico). Sem exigência de plano.
- `os_type = 'partner'` → gera PDF **do parceiro**:
  - sem plano → **básico** (só o básico, sem detalhes, sem checklist de conclusão);
  - Premium/Cortesia → **personalizado** (template `partner_warranty_templates`: logo, cores, `company_name`, CNPJ, endereço, telefone + checklist de conclusão).
- `os_type = 'none'` → **só a OS do parceiro** (nunca a da AR), mesma regra acima de plano.

**Response**: `application/pdf` (inline), espelhando `app/api/partner/warranty/generate/route.ts`.

### 4.4 `GET /api/partner/service-orders` — lista (ajuste)

Filtro atual: `.or(partner_id.eq.X, accepted_by.eq.X)`. Novo: incluir OS onde o parceiro é **membro da equipe**:

```ts
// ids de OS onde o parceiro é membro (não-dono)
const { data: memberRows } = await admin
  .from("service_team_members")
  .select("service_order_id, ficha_id")
  .eq("partner_id", partnerId)
  .eq("role", "member");

const memberSoIds = memberRows?.map(r => r.service_order_id).filter(Boolean) ?? [];
// → .or(`partner_id.eq.${partnerId},accepted_by.eq.${partnerId},id.in.(${memberSoIds.join(",")})`)
```

> Fichas em que o parceiro é membro: só aparecem quando já viraram OS (não há página de ficha — ver 7.5).

---

## 5. Pagamento (Mercado Pago)

Hoje (`app/api/mercadopago/pay/route.ts`): `collector_id = dono` + `application_fee = comissão` (2 receivers).

**Novo fluxo:**
1. Busca a equipe da OS: `service_order_id = X` **OU** `ficha_id = (SELECT id FROM partner_fichas WHERE service_order_id = X)`.
2. Se existe equipe com membros:
   - **Todos** (dono + membros) com `mp_account_id` conectado → tenta pagamento com **múltiplos receivers** (MP `split`: comissão → AR, cada membro → seu valor, dono → resto).
   - **Algum sem MP** → cai pro comportamento atual (dono recebe tudo) + registro interno da divisão (quem é quanto) — o dono repassa por fora.
3. Qualquer erro na tentativa de split → **fallback** silencioso pro fluxo atual (nunca quebra o pagamento do cliente).

**Registro interno é sempre gravado** (independente do split), alimentando a seção Equipe e Valores e futuros relatórios.

### 5.1 Split no Mercado Pago — formato e limitações

O MP suporta múltiplos recebedores via `split` no payload do pagamento (`{ receiver_id, amount }`), **desde que** a conta coletora tenha a feature de *money split* habilitada. Complicações reais:

- A **conta coletora** (a AR) precisa suportar `split` — caso contrário a API rejeita.
- Cada recebedor precisa ser uma conta MP válida (`mp_account_id` presente em `partners`).
- O `application_fee` (comissão da AR) **não pode** coexistir com `split` no mesmo payload — na divisão, a comissão vira **um receiver adicional** (a própria AR).

**Estratégia implementada (degradação com elegância):**

```
1. Busca equipe da OS (âncora: ficha_id ou service_order_id)
2. Se equipe tem membros:
     a. Se TODOS (dono + membros) têm mp_account_id:
        → tenta pagamento com split:
            receiver 1 = AR            → comissão
            receiver 2 = dono          → valor do dono
            receiver 3..N = membros    → valor de cada um
        → se a API rejeitar (feature off / erro): cai no passo 3
     b. Se ALGUM member não tem mp_account_id:
        → vai direto pro passo 3 (dono recebe tudo)
3. Fallback: fluxo atual — collector_id = dono, application_fee = comissão
   (comportamento idêntico ao de hoje)
```

**Registro interno (sempre):** mesmo no fallback, grava `service_team_members` com os valores — é a fonte de verdade do "quem recebe quanto". O repasse fora do sistema é responsabilidade do dono.

> ⚠️ O passo 2a é **opcional e reversível**: se a conta AR não tiver money split, o sistema simplesmente nunca usa o passo 2a e tudo funciona como hoje. Nenhum risco pro cliente.

---

## 6. OS e Garantia (documentos)

### 6.1 Geração de OS pelo parceiro — nova rota

`POST /api/partner/os/generate` → `{ service_order_id, preview? }` retorna PDF.

| `os_type` | Plano | Comportamento |
|---|---|---|
| `ar_consertos` | qualquer | PDF marca AR (template básico), **sem opção de customização**. |
| `partner` | sem plano | PDF **básico** da marca dele (só o básico, sem detalhes). |
| `partner` | Premium/Cortesia | PDF **personalizada**: template dele (`partner_warranty_templates`) + **checklist de marcação de conclusão** — nunca igual ao da AR. |
| `none` | qualquer | Sem botão de OS. Se o parceiro criar depois → **sempre a OS dele** (regra acima). |

- O admin continua gerando OS da AR pelo caminho atual (`generateOSPDF` em `app/private/pedidos/page.tsx`).
- Reuso do gerador existente: adaptar `src/lib/generateOSPDF.ts` para aceitar variante `partner` (marca do parceiro) ou criar `generatePartnerOSPDF`.

### 6.2 Garantia

- **Sem mudança de regra**: `POST /api/partner/warranty/generate` continua exigindo plano Premium/Cortesia (`allows_photos`).
- Vale também pra OS de oferta (o dono gera garantia da OS da oferta se quiser e tiver plano).

---

## 7. UI

### 7.1 Admin — `src/components/admin/PassarParaParceiroDialog.tsx`

- **Destino**: radio "Todos da categoria" (padrão) / "Parceiros específicos" → lista com checkbox + busca (parceiros ativos da categoria, mostrando MP e plano).
- **Tipo de OS**: 3 radio cards (AR / do parceiro / sem OS) com as descrições do mockup.
- **Modo edição**: mesmo dialog recebe um botão "Editar oferta" em `app/private/pedidos/page.tsx` → carrega dados atuais (`update_service_offer` em vez de `create_service_offer`).
- Mostra o líquido calculado (total − comissão).

### 7.2 Parceiro — seção "Equipe e Valores"

Novo componente `src/components/EquipeValoresSection.tsx`, usado em:
- `app/parceiro/servicos/[orderId]/page.tsx` (OS — oferta aceita e serviço criado)
- **Página de detalhe de ficha-only** — ⚠️ **descoberta na revisão**: `app/parceiro/fichario/[id]` **não existe** (sem página, sem rewrite; os links em `servicos/page.tsx` e `clientes/[id]/page.tsx` dão 404 hoje). **Decisão: não criar a página** — ver seção 7.5 (redirecionamento).

Comportamento (igual ao mockup):
- Lista de linhas: dono (auto) + membros com input de valor.
- Botão **"+ Adicionar pessoa"** → modal de busca (qualquer parceiro ativo); bloqueia com aviso quando atingir o limite do plano.
- **Barra de soma** com estado verde/vermelho; `SALVAR` desabilitado se passar do líquido.
- Cada membro mostra badge **MP conectado** (tenta split) / **sem MP** (só registro).
- Modo admin: banner + todos os campos editáveis, inclusive o do dono.

### 7.3 Admin — equipe na pedidos

Em `app/private/pedidos/page.tsx` (detalhe da OS): reutilizar `EquipeValoresSection` em modo admin.

### 7.4 Listas

- `app/parceiro/servicos/page.tsx`: OS de oferta aceita **aparece** na lista (já aparece) mas **não entra no contador** (3.4). Exibir tag "Oferta" para diferenciar.
- A pessoa adicionada passa a ver o serviço na lista dela (o GET de serviços/OS precisa incluir OS onde o partner é membro da equipe — hoje filtra por `partner_id`/`accepted_by`).

### 7.5 Ficha sem página de detalhe (404 — decisão: redirecionar)

`app/parceiro/fichario/[id]` não existe e **não será criada** neste escopo. Corrigir os links que apontam pra lá:

- **Ficha que JÁ virou OS** (`service_order_id != null`) → link vai pra `/parceiro/servicos/{service_order_id}` (lá tem a seção Equipe e Valores).
- **Ficha ainda sem OS** (`ficha_only`) → link volta pra **lista** `/parceiro/servicos` (sem página de detalhe por enquanto).

Onde corrigir:
- `app/parceiro/servicos/page.tsx` (~linha 159): `is_ficha_only ? /parceiro/fichario/${s.id} : ...` — para ficha-only, usar `s.ficha?.service_order_id ? /parceiro/servicos/${s.ficha.service_order_id} : /parceiro/servicos`.
- `app/parceiro/clientes/[id]/page.tsx` (~linha 260): mesmo tratamento para `f.service_order_id`.

> Observação: sem página de detalhe, a ficha sem OS não terá edição de equipe até virar OS — aceitável por enquanto (equipe de ficha-only fica para fase futura).

---

## 8. Arquivos afetados

**SQL (1 migration):** `supabase/migrations/20261127000001_service_team_and_offer_v2.sql`
- tabela + índices + RLS `service_team_members`
- `create_service_offer` (2 novos params) + GRANT
- `update_service_offer` (novo)
- `save_service_team` (novo)
- `service_orders.os_type`
- drop `afiliado_partner_ids` + trigger `validate_afiliados_limit`

**Frontend:**
- `src/components/admin/PassarParaParceiroDialog.tsx` — destino múltiplo, os_type, modo edição
- `app/private/pedidos/page.tsx` — botão editar oferta, seção de equipe (admin)
- `src/components/EquipeValoresSection.tsx` — **novo**
- `app/parceiro/servicos/[orderId]/page.tsx` — seção equipe
- `app/parceiro/servicos/novo/page.tsx` — remover `has_afiliacao`/`afiliado_partner_ids` (membros passam a ser adicionados no detalhe, com valor)
- `app/parceiro/servicos/page.tsx` — contador + tag "Oferta" + redirecionamento dos links de ficha (7.5)
- `app/parceiro/clientes/[id]/page.tsx` — redirecionamento do link de ficha (7.5)

**API:**
- `app/api/partner/service-team/route.ts` — **novo** (POST salvar equipe; GET listar)
- `app/api/partner/service-orders/route.ts` — parar de gravar `afiliado_partner_ids`; GET inclui OS onde é membro
- `app/api/partner/fichas/route.ts` — parar de gravar `afiliado_partner_ids`
- `app/api/partner/os/generate/route.ts` — **novo** (PDF OS do parceiro)
- `app/api/mercadopago/pay/route.ts` — tentativa de split (fallback seguro)

**Lib / helpers:**
- `src/lib/generateOSPDF.ts` — variantes: `ar_consertos` (atual) e `partner` (marca do parceiro, com/sem checklist)
- `src/lib/security.ts` — remover `has_afiliacao` / `afiliado_partner_ids` do schema
- `src/lib/partner-api-helpers.ts` — remover `has_afiliacao` do zod schema
- `src/lib/partner-plan.ts` — sem mudança (reusar `limits.maxAfiliadosPerFicha` e `isPremium`/`isCortesia`)

**SQL:**
- `supabase/migrations/20261127000001_service_team_and_offer_v2.sql` — conteúdo completo na seção 2.5

**Testes (Playwright, em `tests/`):**
- `tests/oferta-equipe.spec.ts` — **novo**: admin cria oferta com 2 parceiros específicos; parceiro vê oferta; aceita; adiciona pessoa com valor; barra bloqueia valor acima do líquido; admin edita valores
- `tests/servicos-contador.spec.ts` — **novo**: OS de oferta aceita não entra no contador "X/Y serviços ativos"

---

## 9. Sequência de implementação (sugestão de fases)

| Fase | Entrega | Depende |
|---|---|---|
| 1 | **SQL**: migration completa (tabela, RPCs, os_type, drops) → rodar no SQL Editor | — |
| 2 | **Ajuste TS pós-drop**: remover `has_afiliacao`/`afiliado_partner_ids` de `security.ts`, `partner-api-helpers.ts`, 2 rotas e `servicos/novo/page.tsx` | 1 |
| 3 | **Contador + tag "Oferta"** + redirecionamento dos links de ficha (7.5) | — (independe) |
| 4 | **Dialog do admin**: destino múltiplo + tipo de OS + modo edição (`create`/`update_service_offer`) | 1 |
| 5 | **Equipe e Valores**: rota API + componente `EquipeValoresSection` + página do parceiro + modo admin em `private/pedidos` | 1, 4 |
| 6 | **OS do parceiro**: rota de PDF + 3 variantes por plano | 1, 5 |
| 7 | **Split MP**: tentativa com fallback | 1, 5 |
| 8 | **Testes** Playwright + validação `npx tsc --noEmit` a cada etapa | tudo |

**Ordem de validação:** `npx tsc --noEmit` **depois de cada fase** (padrão do projeto). Teste manual no dev server (porta 3000) nas fases 3-7.

> ⚠️ Regra do projeto: `app/api/chat/route.ts` é intocável (exceto ordem de modelos). Nada nesta spec o toca.

---

## 10. Riscos & mitigações

| Risco | Impacto | Mitigação |
|-------|---------|-----------|
| Conta MP sem permissão de *money split* | Split real nunca acontece | Fallback automático pro fluxo atual (dono recebe tudo) + registro interno. Pagamento do cliente **nunca** falha por isso. Feature é opcional e reversível. |
| `application_fee` x `split` são incompatíveis no MP | Split rejeitado | Na divisão, a comissão vira **um receiver adicional** (a própria AR). Se ainda assim rejeitar → fallback. |
| `offered_to` com lista específica + expiração | Oferta não expira | `expire_service_offers` já usa `offered_to` — sem mudança, mas **validar no teste** (fase 8). |
| Queda do contador "escondendo" limite real | Parceriro cria serviço e toma bloqueio | Contador passa a ser idêntico à query de limite (`partner_fichas`) — consistência garantida. |
| Editar comissão depois de aceita | Dono vê o valor mudar | Notificação ao dono quando comissão muda após aceitação (RPC `update_service_offer`). |
| `os_type` editável após gerar documento | Documento com marca inconsistente | Bloqueio no RPC/UI depois da primeira geração. |
| Remover `afiliado_partner_ids` quebrando código residual | `tsc` quebra | Fase 2 do plano remove **todos** os 13 usos mapeados (`grep` feito: `security.ts`, `partner-api-helpers.ts`, 2 rotas, `servicos/novo/page.tsx`). |
| RLS da tabela nova vaza equipe entre parceiros | Dado de outro parceiro exposto | Política `stm_select` restrita a admin/dono/membro; escrita **só** via RPC `SECURITY DEFINER` (sem policy de escrita). |
| `save_service_team` faz DELETE+INSERT (replace) | Race condition entre 2 salvamentos | Replace dentro da mesma transação (RPC é atômico). Aceitável no uso real (1 dono + 1 admin). |
| Perda de histórico de valores | Não dá pra auditar quem ganhou o quê | Fora de escopo (seção 12). Mitigação futura: colunas `updated_at`/`added_by` já existem na tabela. |
| Ficha sem OS não tem página de detalhe | Não dá pra editar a equipe da ficha-only | Redirecionamento para a lista (7.5). Equipe de ficha-only entra em fase futura. |

---

## 11. Plano de testes

### 11.1 Manual (dev server, porta 3000)

| # | Cenário | Resultado esperado |
|---|---------|--------------------|
| 1 | Admin cria oferta com **2 parceiros específicos** | Só os 2 recebem notificação e veem na aba Ofertas |
| 2 | Admin cria oferta **sem** marcar (todos da categoria) | Todos os ativos da categoria recebem |
| 3 | Admin edita a oferta (comissão) depois de aceita | Dono recebe notificação; líquido recalculado |
| 4 | Parceiro aceita oferta e adiciona 1 pessoa com R$ 150 | Soma barra verde; adicionado vê o serviço na lista dele + notificação |
| 5 | Adicionado define valor > líquido | Barra vermelha, **SALVAR desabilitado**, banco recusa se forçar |
| 6 | Parceiro Básico tenta adicionar 2ª pessoa | Modal bloqueia com aviso "Limite do plano: 1 de 1" |
| 7 | Trocar para Premium e adicionar 2ª pessoa | Permitido |
| 8 | Admin edita valores na página de pedidos | Banner admin + valor do dono editável |
| 9 | Oferta aceita aparece em "Meus Serviços" | Aparece **sem** entrar no contador "X/Y serviços ativos" |
| 10 | OS de oferta → gerar OS | `ar_consertos` = PDF da AR (marcado, travado); `partner` = PDF dele; sem plano = básica; com plano = personalizada com checklist |
| 11 | Gerar garantia sem plano vs com plano | Sem plano: bloqueado; Premium/Cortesia: gera PDF |
| 12 | Link de ficha-only em "Meus Serviços" | Vai pra lista (sem 404) |

### 11.2 Automatizado (Playwright, `tests/oferta-equipe.spec.ts`)

- Admin cria oferta multi-destino → notificação chega só nos marcados.
- Parceiro adiciona membro → valor salvo, barra atualiza, RPC retorna `net_total` correto.
- Soma acima do líquido → erro 400 e estado de erro na UI.
- Limite do plano Basic respeitado (1 membro).

### 11.3 Validação estática

- `npx tsc --noEmit` **limpo** ao final de cada fase.
- `npx eslint` nos arquivos tocados (o projeto tem `.eslintrc.json`).

---

## 12. Fora de escopo (fases futuras)

- Histórico/auditoria de edições do admin (log de quem mudou o quê).
- Tela de relatório mostrando quanto cada membro recebeu ao longo do tempo.
- Ajuste de valores pelos próprios membros (hoje só dono + admin).
- Estender split MP para fichas convertidas em OS com pagamento anterior.
- Página de detalhe de ficha (`/parceiro/fichario/[id]`) — hoje redireciona pra lista.
- Equipe em ficha que ainda não virou OS (sem página de detalhe).
- Convite com confirmação do adicionado (decidido: **só notificação**).
- Equipe em OS sem vínculo de plano (ex.: OS antiga criada antes dos planos).

---

## 13. Decisões fechadas na conversa (traceabilidade)

| Pergunta | Resposta | Onde aparece no doc |
|---|---|---|
| "oferta não é diferente de ficha criada" | Oferta **é** diferente de ficha — fluxo separado, não conta no limite | 1 (decisão 1), 3.4 |
| Admin manda pra 1, vários ou todos? | **Vários específicos + todos** | 1 (2), 3.1, 7.1 |
| Quem adiciona gente e como divide? | O **aceitante divide** o valor dele, com **valores que ele escolhe** | 1 (3, 5), 3.3 |
| Pagamento real ou só registro? | **Ambos**: tenta split no MP; sem MP → só registro | 1 (11), 4 |
| Added precisa aceitar? | **Só notifica** | 1 (7), 3.3 |
| Quem pode ser adicionado? | Qualquer parceiro ativo, **com limite do plano** | 1 (6), 3.3 |
| Vale pra ficha também? | **Sim** — afiliado unificado com valor | 1 (8), 2.1 |
| Admin pode mexer? | **Admin pode tudo** | 1 (4, 9), 3.2, 7.3 |
| Soma passa do total? | **Bloqueia** | 1 (5), 3.3, 4.1 |
| Como editar a oferta? | Admin **edita tudo, sempre** | 1 (4), 3.2 |
| Tipo de OS? | **3 opções** (AR / parceiro / sem OS), admin escolhe | 1 (12), 2.2, 6.1 |
| OS do parceiro exige plano? | Sem plano = **básica**; com plano = **personalizada** | 1 (13), 6.1 |
| Garantia? | **Segue o plano** | 1 (14), 6.2 |
| OS da AR pode mudar? | **Não** — travada na marca AR | 1 (12), 2.2 |
| "sem OS" → parceiro cria depois, qual? | **Sempre a OS dele** | 1 (12), 6.1 |
| Onde fica a equipe? | **Detalhe do serviço** | 1 (10), 7.2 |
| Página de ficha (404)? | **Não criar** — redirecionar (OS → página da OS; sem OS → lista) | 7.5 |
| Migração de fichas antigas? | Sem dados reais — **livre** | 1 (15), 2.3, 2.5 item 9 |

---

**Mockup interativo:** `docs/superpowers/mockups/oferta-equipe.html` — 4 abas: criar oferta, equipe e valores, OS & garantia, resumo.

**Estimativa:** ~4-6 sessões de trabalho (SQL → TS → UI → PDF → MP), validando com `npx tsc --noEmit` a cada etapa.
