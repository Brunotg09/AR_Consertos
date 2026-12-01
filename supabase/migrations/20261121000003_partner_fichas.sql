/*
 * Fichas do Parceiro (fichário) + trigger de limite por plano
 */

CREATE TYPE public.ficha_status AS ENUM (
  'aberta', 'agendada', 'em_andamento', 'concluida', 'cancelada'
);

CREATE TABLE IF NOT EXISTS public.partner_fichas (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id          uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  client_id           uuid REFERENCES public.partner_clients(id) ON DELETE SET NULL,
  client_name         text NOT NULL,
  client_phone        text,
  client_email        text,
  address             text,
  equipment           text,
  equipment_brand     text,
  equipment_model     text,
  description         text,
  status              public.ficha_status NOT NULL DEFAULT 'aberta',
  scheduled_date      timestamptz,
  scheduled_window_start timestamptz,
  scheduled_window_end   timestamptz,
  partner_value       numeric(10,2),
  commission_percentage numeric(5,2),
  service_order_id    uuid REFERENCES public.service_orders(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  completed_at        timestamptz
);

CREATE INDEX IF NOT EXISTS idx_partner_fichas_partner
  ON public.partner_fichas(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_fichas_status
  ON public.partner_fichas(status);
CREATE INDEX IF NOT EXISTS idx_partner_fichas_client
  ON public.partner_fichas(client_id);
CREATE INDEX IF NOT EXISTS idx_partner_fichas_scheduled
  ON public.partner_fichas(scheduled_date);

ALTER TABLE public.partner_fichas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "partner_own_fichas" ON public.partner_fichas;
CREATE POLICY "partner_own_fichas" ON public.partner_fichas
  FOR ALL
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  )
  WITH CHECK (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "admin_all_partner_fichas" ON public.partner_fichas;
CREATE POLICY "admin_all_partner_fichas" ON public.partner_fichas
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Trigger: updated_at
CREATE OR REPLACE FUNCTION public.touch_partner_ficha()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  IF NEW.status = 'concluida' AND OLD.status <> 'concluida' THEN
    NEW.completed_at = now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_partner_ficha_update ON public.partner_fichas;
CREATE TRIGGER on_partner_ficha_update
  BEFORE UPDATE ON public.partner_fichas
  FOR EACH ROW EXECUTE FUNCTION public.touch_partner_ficha();

-- ============================================================
-- TRIGGER: limite de fichas ativas por plano
-- Fichas ativas = status IN ('aberta','agendada','em_andamento')
-- Básico: 2 | Premium/Cortesia: -1 (ilimitado)
-- ============================================================
CREATE OR REPLACE FUNCTION public.check_ficha_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_limit integer;
  v_active_count integer;
BEGIN
  -- Só valida ao criar ou ao mudar status PARA ativo
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('aberta','agendada','em_andamento') THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.status = OLD.status THEN
      RETURN NEW;
    END IF;
    IF NEW.status NOT IN ('aberta','agendada','em_andamento') THEN
      RETURN NEW; -- saindo de ativo, libera vaga
    END IF;
    IF OLD.status IN ('aberta','agendada','em_andamento') THEN
      RETURN NEW; -- já era ativo, não muda contagem
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  -- Busca limite do plano ativo do parceiro
  SELECT COALESCE(p.max_active_fichas, 2) INTO v_limit
    FROM public.partner_subscriptions s
    JOIN public.partner_plans p ON p.id = s.plan_id
   WHERE s.partner_id = NEW.partner_id
     AND s.status = 'active'
   ORDER BY s.created_at DESC
   LIMIT 1;

  -- Fallback: se não tem assinatura ativa, usa Básico (2)
  IF v_limit IS NULL THEN
    v_limit := 2;
  END IF;

  -- Ilimitado
  IF v_limit < 0 THEN
    RETURN NEW;
  END IF;

  -- Conta fichas atuais ativas (excluindo a própria se UPDATE)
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