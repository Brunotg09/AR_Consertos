-- ============================================================
-- RECONCILIAÇÃO DO SCHEMA DO PARCEIRO
-- Data: 2026-11-24
--
-- O banco tinha partner_fichas criado apenas com as colunas
-- originais (address/equipment), mas a aplicação evoluída usa
-- client_cpf/client_address/equipment_type/equipment_serial/
-- has_afiliacao/afiliado_partner_ids/notes.
--
-- Sem estas colunas:
--   * o INSERT em partner_fichas falha (trigger de afiliados);
--   * a listagem/edição da ficha falha (coluna inexistente);
--   * a conversão ficha -> OS falha.
--
-- Idempotente: pode rodar quantas vezes quiser.
-- ============================================================

-- 1. Colunas usadas pela aplicação
ALTER TABLE public.partner_fichas
  ADD COLUMN IF NOT EXISTS client_cpf text;

ALTER TABLE public.partner_fichas
  ADD COLUMN IF NOT EXISTS client_address jsonb;

ALTER TABLE public.partner_fichas
  ADD COLUMN IF NOT EXISTS equipment_type text;

ALTER TABLE public.partner_fichas
  ADD COLUMN IF NOT EXISTS equipment_serial text;

ALTER TABLE public.partner_fichas
  ADD COLUMN IF NOT EXISTS has_afiliacao boolean NOT NULL DEFAULT false;

ALTER TABLE public.partner_fichas
  ADD COLUMN IF NOT EXISTS afiliado_partner_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE public.partner_fichas
  ADD COLUMN IF NOT EXISTS notes text;

-- 2. Backfill a partir das colunas antigas
UPDATE public.partner_fichas
   SET equipment_type = equipment
 WHERE equipment_type IS NULL
   AND equipment IS NOT NULL;

UPDATE public.partner_fichas
   SET client_address = jsonb_build_object('full', address)
 WHERE client_address IS NULL
   AND address IS NOT NULL;

-- CPF/telefone a partir do cliente vinculado (quando existir)
UPDATE public.partner_fichas f
   SET client_cpf = c.cpf
  FROM public.partner_clients c
 WHERE f.client_id = c.id
   AND f.client_cpf IS NULL
   AND c.cpf IS NOT NULL;

-- 3. Índices úteis
CREATE INDEX IF NOT EXISTS idx_partner_fichas_client_cpf
  ON public.partner_fichas(client_cpf);

CREATE INDEX IF NOT EXISTS idx_partner_fichas_afiliados
  ON public.partner_fichas USING GIN(afiliado_partner_ids);

-- 4. Garante que o trigger de limite de afiliados enxergue a coluna
--    (CREATE OR REPLACE é seguro e resolve o erro de runtime
--     "record NEW has no field afiliado_partner_ids").
CREATE OR REPLACE FUNCTION public.validate_afiliados_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_max integer;
BEGIN
  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.afiliado_partner_ids IS DISTINCT FROM OLD.afiliado_partner_ids) THEN
    IF NEW.afiliado_partner_ids IS NULL OR array_length(NEW.afiliado_partner_ids, 1) = 0 THEN
      RETURN NEW;
    END IF;

    SELECT COALESCE(p.max_afiliados_per_ficha, 2) INTO v_max
      FROM public.partner_subscriptions s
      JOIN public.partner_plans p ON p.id = s.plan_id
     WHERE s.partner_id = NEW.partner_id
       AND s.status = 'active'
     ORDER BY s.created_at DESC
     LIMIT 1;

    IF v_max IS NULL THEN
      v_max := 2;
    END IF;

    IF v_max >= 0 AND array_length(NEW.afiliado_partner_ids, 1) > v_max THEN
      RAISE EXCEPTION 'Limite de afiliados por ficha atingido (máximo: %)', v_max
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_afiliados_limit ON public.partner_fichas;
CREATE TRIGGER trg_validate_afiliados_limit
  BEFORE INSERT OR UPDATE ON public.partner_fichas
  FOR EACH ROW EXECUTE FUNCTION public.validate_afiliados_limit();

-- 5. Garante a função de limite de fichas (idempotente)
CREATE OR REPLACE FUNCTION public.check_ficha_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_limit integer;
  v_active_count integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('aberta','agendada','em_andamento') THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.status = OLD.status THEN
      RETURN NEW;
    END IF;
    IF NEW.status NOT IN ('aberta','agendada','em_andamento') THEN
      RETURN NEW;
    END IF;
    IF OLD.status IN ('aberta','agendada','em_andamento') THEN
      RETURN NEW;
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  SELECT COALESCE(p.max_active_fichas, 2) INTO v_limit
    FROM public.partner_subscriptions s
    JOIN public.partner_plans p ON p.id = s.plan_id
   WHERE s.partner_id = NEW.partner_id
     AND s.status = 'active'
   ORDER BY s.created_at DESC
   LIMIT 1;

  IF v_limit IS NULL THEN
    v_limit := 2;
  END IF;

  IF v_limit < 0 THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_active_count
    FROM public.partner_fichas
   WHERE partner_id = NEW.partner_id
     AND status IN ('aberta','agendada','em_andamento')
     AND (TG_OP = 'INSERT' OR id <> NEW.id);

  IF v_active_count >= v_limit THEN
    RAISE EXCEPTION 'Limite de fichas ativas atingido (máximo: %)', v_limit
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_check_ficha_limit ON public.partner_fichas;
CREATE TRIGGER trg_check_ficha_limit
  BEFORE INSERT OR UPDATE ON public.partner_fichas
  FOR EACH ROW EXECUTE FUNCTION public.check_ficha_limit();

-- 6. Garante a coluna updated_at e o trigger de toque
ALTER TABLE public.partner_fichas
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- 7. Conclusão de serviço: fotos passam a ser recurso do plano Premium,
--    então o RPC não pode exigir fotos de todos os parceiros.
--    Também aceita concluir direto uma OS "accepted" (sem precisar iniciar).
CREATE OR REPLACE FUNCTION public.complete_partner_service(
  p_service_order_id uuid,
  p_technical_report text,
  p_before_photos text[],
  p_after_photos text[],
  p_signature_url text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_partner_id uuid;
BEGIN
  SELECT id INTO v_partner_id
    FROM public.partners
   WHERE user_id = auth.uid();

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'Parceiro não encontrado';
  END IF;

  IF p_technical_report IS NULL OR trim(p_technical_report) = '' THEN
    RAISE EXCEPTION 'Relatório técnico é obrigatório';
  END IF;

  UPDATE public.service_orders SET
    status = 'completed',
    technical_report = p_technical_report,
    before_photos = COALESCE(p_before_photos, '{}'),
    after_photos = COALESCE(p_after_photos, '{}'),
    signature_url = p_signature_url,
    completed_at = now(),
    updated_at = now()
  WHERE id = p_service_order_id
    AND status IN ('accepted', 'in_progress')
    AND (accepted_by = v_partner_id OR partner_id = v_partner_id);

  RETURN FOUND;
END;
$$;

-- 8. Tipos de notificação usados pela aplicação (o constraint foi
--    recriado em 20261122000002 sem os tipos de ficha/plano).
ALTER TABLE public.partner_notifications
  DROP CONSTRAINT IF EXISTS partner_notifications_type_check;

ALTER TABLE public.partner_notifications
  ADD CONSTRAINT partner_notifications_type_check
  CHECK (type IN (
    'service_offer', 'offer_accepted', 'offer_expired', 'service_update',
    'payment_registered', 'rating_received',
    'chat_admin_waiting', 'chat_admin_joined', 'chat_admin_closed',
    'ficha_created', 'ficha_scheduled', 'ficha_completed',
    'promo_ending', 'plan_downgraded', 'plan_upgraded',
    'warranty_generated'
  ));
