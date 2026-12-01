-- ============================================================
-- MIGRATION: Oferta v2 (destino multi + os_type) + Equipe e Valores
-- Data: 2026-11-27
-- Parte 1/2 (expand): cria tabela, colunas, helpers e RPCs.
-- Parte 2/2 (contract): 20261127000002_remove_legacy_affiliados.sql
--   (rodar só depois do deploy do código sem has_afiliacao)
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
-- 2) Tipo de OS na oferta + marcador de geração de documento
-- ------------------------------------------------------------
ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS os_type text NOT NULL DEFAULT 'ar_consertos';

ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS os_generated_at timestamptz;

COMMENT ON COLUMN public.service_orders.os_type IS
  'Tipo de OS: ar_consertos (marca AR), partner (parceiro) ou none (parceiro cria depois)';
COMMENT ON COLUMN public.service_orders.os_generated_at IS
  'Momento em que o PDF da OS foi gerado (trava a troca de os_type)';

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
-- 3) Tipos de notificação novos (lista real = 20261124000001 + team_*)
-- ------------------------------------------------------------
ALTER TABLE public.partner_notifications DROP CONSTRAINT IF EXISTS partner_notifications_type_check;
ALTER TABLE public.partner_notifications
  ADD CONSTRAINT partner_notifications_type_check
  CHECK (type IN (
    'service_offer', 'offer_accepted', 'offer_expired', 'service_update',
    'payment_registered', 'rating_received',
    'chat_admin_waiting', 'chat_admin_joined', 'chat_admin_closed',
    'ficha_created', 'ficha_scheduled', 'ficha_completed',
    'promo_ending', 'plan_downgraded', 'plan_upgraded',
    'warranty_generated',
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
--    (SECURITY DEFINER + validação de identidade interna;
--     IS DISTINCT FROM fecha o buraco do NULL em auth.uid())
-- ------------------------------------------------------------
DO $$
BEGIN
  -- Remove assinatura antiga (p_ficha_id, p_service_order_id, p_members)
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname = 'save_service_team'
      AND n.nspname = 'public'
      AND pg_get_function_identity_arguments(p.oid) = 'uuid, uuid, jsonb'
  ) THEN
    EXECUTE 'DROP FUNCTION public.save_service_team(uuid, uuid, jsonb)';
  END IF;
  -- Remove assinatura nova se já existir
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proname = 'save_service_team'
      AND n.nspname = 'public'
      AND pg_get_function_identity_arguments(p.oid) = 'jsonb, uuid, uuid'
  ) THEN
    EXECUTE 'DROP FUNCTION public.save_service_team(jsonb, uuid, uuid)';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.save_service_team(
  p_members jsonb,
  p_ficha_id uuid DEFAULT NULL,
  p_service_order_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_owner uuid;
  v_total numeric;
  v_comm numeric;
  v_net numeric;
  v_max int;
  v_count int := 0;
  v_sum numeric := 0;
  v_owner_value numeric := 0;
  v_has_owner boolean := false;
  v_old_ids uuid[] := '{}';
  v_cur_ids uuid[] := '{}';
  v_new_rows jsonb := '[]';
  v_removed uuid[] := '{}';
  v_so_anchor uuid;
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
    SELECT f.partner_id, f.service_order_id,
           COALESCE(f.partner_value, 0), COALESCE(f.commission_percentage, 0)
      INTO v_owner, v_so_anchor, v_total, v_comm
    FROM public.partner_fichas f
    WHERE f.id = p_ficha_id;
    IF v_owner IS NULL THEN RAISE EXCEPTION 'Ficha não encontrada'; END IF;
  ELSE
    SELECT COALESCE(so.partner_id, so.accepted_by),
           COALESCE(so.total, so.amount_paid, 0),
           COALESCE(so.commission_percentage, 0)
      INTO v_owner, v_total, v_comm
    FROM public.service_orders so
    WHERE so.id = p_service_order_id;
    IF v_owner IS NULL THEN RAISE EXCEPTION 'OS não encontrada'; END IF;
    v_so_anchor := p_service_order_id;
  END IF;

  IF NOT public.is_admin() THEN
    -- IS DISTINCT FROM: chamador sem identidade (service_role/anon) também cai aqui
    IF v_owner IS DISTINCT FROM (
         SELECT p.id FROM public.partners p WHERE p.user_id = v_uid LIMIT 1
       ) THEN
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

    IF v_partner = ANY(v_cur_ids) THEN
      RAISE EXCEPTION 'Parceiro % repetido na equipe', v_partner;
    END IF;
    v_cur_ids := array_append(v_cur_ids, v_partner);

    IF v_is_owner THEN
      v_has_owner := true;
      v_owner_value := v_val;
    ELSE
      v_count := v_count + 1;
      v_sum := v_sum + v_val;
    END IF;
  END LOOP;

  IF NOT v_has_owner THEN
    RAISE EXCEPTION 'Equipe precisa ter o dono';
  END IF;

  -- limite do plano do dono (sem assinatura ativa = Básico, 1)
  v_max := COALESCE(public.get_partner_max_afiliados(v_owner), 1);
  IF v_max >= 0 AND v_count > v_max THEN
    RAISE EXCEPTION 'Limite do plano atingido: máximo de % pessoa(s) na equipe', v_max;
  END IF;

  -- soma não pode passar do líquido
  IF (v_sum + v_owner_value) > v_net + 0.001 THEN
    RAISE EXCEPTION 'Soma dos valores (R$ %) passa do líquido (R$ %)',
      round(v_sum + v_owner_value, 2), v_net;
  END IF;

  -- quem já estava na equipe (pra notificar só os novos e avisar quem saiu)
  SELECT COALESCE(array_agg(partner_id), '{}')
    INTO v_old_ids
  FROM public.service_team_members
  WHERE (p_ficha_id IS NOT NULL AND ficha_id = p_ficha_id)
     OR (p_service_order_id IS NOT NULL AND service_order_id = p_service_order_id);

  -- replace da equipe
  DELETE FROM public.service_team_members
  WHERE (p_ficha_id IS NOT NULL AND ficha_id = p_ficha_id)
     OR (p_service_order_id IS NOT NULL AND service_order_id = p_service_order_id);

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

    -- dono não recebe notificação (é quem edita; admin já tem fluxo próprio)
    IF NOT v_is_owner THEN
      v_new_rows := v_new_rows || jsonb_build_array(jsonb_build_object(
        'partner_id', v_partner,
        'value', v_val,
        'is_new', NOT (v_partner = ANY(v_old_ids))
      ));
    END IF;
  END LOOP;

  -- quem saiu da equipe
  SELECT COALESCE(array_agg(x), '{}')
    INTO v_removed
  FROM unnest(v_old_ids) x
  WHERE NOT (x = ANY(v_cur_ids));

  IF array_length(v_removed, 1) IS NOT NULL THEN
    INSERT INTO public.partner_notifications
      (partner_id, type, title, message, service_order_id, data)
    SELECT
      unnest(v_removed),
      'team_removed',
      'Você saiu de um serviço',
      'Você foi removido da equipe de um serviço.',
      v_so_anchor,
      jsonb_build_object('removed_by', v_owner);
  END IF;

  -- notifica APENAS os membros recém-adicionados (só notifica, sem aceitar)
  INSERT INTO public.partner_notifications
    (partner_id, type, title, message, service_order_id, data)
  SELECT
    (r->>'partner_id')::uuid,
    'team_added',
    'Você foi adicionado a um serviço',
    'Você foi adicionado à equipe de um serviço com o valor definido. Confira o serviço na sua lista.',
    v_so_anchor,
    jsonb_build_object('value', (r->>'value')::numeric, 'added_by', v_owner)
  FROM jsonb_array_elements(v_new_rows) r
  WHERE (r->>'is_new')::boolean;

  RETURN jsonb_build_object(
    'ok', true,
    'net_total', v_net,
    'owner_value', v_owner_value,
    'members_total', round(v_sum, 2),
    'max_members', v_max
  );
END;
$$;

-- ------------------------------------------------------------
-- 7) create_service_offer — destino multi + os_type
--    DROP da assinatura antiga (4 params) antes do CREATE:
--    sem isso o PostgREST resolveria o overload antigo.
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_service_offer(uuid, text, numeric, integer);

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

  IF p_category NOT IN ('Ar Condicionado', 'Geladeira', 'Máquina de Lavar', 'TV/Monitor', 'Outros') THEN
    RAISE EXCEPTION 'Categoria inválida';
  END IF;

  IF p_commission_percentage < 0 OR p_commission_percentage > 100 THEN
    RAISE EXCEPTION 'Comissão deve estar entre 0 e 100';
  END IF;

  IF p_expiration_hours IS NULL OR p_expiration_hours <= 0 THEN
    RAISE EXCEPTION 'Tempo de oferta inválido';
  END IF;

  IF p_os_type IS NOT NULL AND p_os_type NOT IN ('ar_consertos', 'partner', 'none') THEN
    RAISE EXCEPTION 'Tipo de OS inválido';
  END IF;

  -- trava: depois que o documento foi gerado, o tipo não muda mais
  IF p_os_type IS NOT NULL AND v_so.os_generated_at IS NOT NULL
     AND p_os_type IS DISTINCT FROM v_so.os_type THEN
    RAISE EXCEPTION 'Tipo de OS não pode ser alterado após a geração do documento';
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
      'Oferta atualizada pela administração',
      'A comissão desta oferta mudou para ' || p_commission_percentage || '%. Confira os valores da equipe.',
      p_service_order_id,
      jsonb_build_object('commission', p_commission_percentage)
    );
  END IF;

  RETURN true;
END;
$$;

-- ------------------------------------------------------------
-- 9) Grants (sem EXECUTE para anon/PUBLIC)
-- ------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.save_service_team(jsonb, uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.create_service_offer(uuid, text, numeric, integer, uuid[], text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.update_service_offer(uuid, text, numeric, integer, uuid[], text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_partner_max_afiliados(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_service_net_total(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.save_service_team(jsonb, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_service_offer(uuid, text, numeric, integer, uuid[], text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_service_offer(uuid, text, numeric, integer, uuid[], text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_partner_max_afiliados(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_service_net_total(uuid) TO authenticated, service_role;

-- ============================================================
-- FIM (parte 1/2)
-- ============================================================
