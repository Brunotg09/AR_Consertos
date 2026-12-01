-- ============================================================
-- MIGRATION: Modo corrida em service_orders
-- - Status: offered, accepted, expired
-- - Oferta: offered_to, offered_at, offer_expires_at, category,
--           commission_percentage
-- - Execução: started_at, cancellation, fotos antes/depois,
--             relatório, assinatura, avaliação
-- - Pagamento: remaining_amount (usa total/amount_paid existentes)
-- Data: 2026-10-10
-- ============================================================

-- 1. partner_id passa a ser nullable (antes do aceite, ninguém é dono)
ALTER TABLE public.service_orders
  ALTER COLUMN partner_id DROP NOT NULL;

-- 2. Novas colunas de oferta
ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS order_item_id integer
    REFERENCES public.order_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS category text
    CHECK (category IN ('Ar Condicionado', 'Geladeira', 'Máquina de Lavar', 'TV/Monitor', 'Outros')),
  ADD COLUMN IF NOT EXISTS commission_percentage numeric(5,2)
    CHECK (commission_percentage >= 0 AND commission_percentage <= 100),
  ADD COLUMN IF NOT EXISTS offered_to uuid[],
  ADD COLUMN IF NOT EXISTS offered_at timestamptz,
  ADD COLUMN IF NOT EXISTS offer_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS accepted_by uuid REFERENCES public.partners(id),
  ADD COLUMN IF NOT EXISTS accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancellation_reason text;

-- 3. Execução e avaliação
ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS technical_report text,
  ADD COLUMN IF NOT EXISTS before_photos text[],
  ADD COLUMN IF NOT EXISTS after_photos text[],
  ADD COLUMN IF NOT EXISTS signature_url text,
  ADD COLUMN IF NOT EXISTS rating integer CHECK (rating BETWEEN 1 AND 5),
  ADD COLUMN IF NOT EXISTS review text,
  ADD COLUMN IF NOT EXISTS rated_at timestamptz;

-- 4. Pagamento: alinhar com o modelo novo de valores
-- (total e amount_paid já existem vindos da migration de comissão)
ALTER TABLE public.service_orders
  ADD COLUMN IF NOT EXISTS remaining_amount numeric,
  ADD COLUMN IF NOT EXISTS mp_payment_ids text[];

-- payment_status: migrar valores PT para EN e trocar constraint
-- (DROP primeiro: senão o UPDATE para 'pending' viola a constraint antiga PT)
ALTER TABLE public.service_orders DROP CONSTRAINT IF EXISTS service_orders_payment_status_check;

UPDATE public.service_orders
SET payment_status = CASE payment_status
  WHEN 'pendente' THEN 'pending'
  WHEN 'pago_parcial' THEN 'partial'
  WHEN 'pago' THEN 'paid'
  WHEN 'cancelado' THEN 'refunded'
  ELSE 'pending'
END
WHERE payment_status IS NOT NULL;

ALTER TABLE public.service_orders
  ALTER COLUMN payment_status SET DEFAULT 'pending';
ALTER TABLE public.service_orders ADD CONSTRAINT service_orders_payment_status_check
  CHECK (payment_status IN ('pending', 'partial', 'paid', 'refunded'));

ALTER TABLE public.service_orders ADD CONSTRAINT so_paid_non_negative
  CHECK (amount_paid >= 0 AND remaining_amount >= 0);

-- 5. Status: adicionar offered/accepted/expired (manter legados por segurança)
ALTER TABLE public.service_orders DROP CONSTRAINT IF EXISTS service_orders_status_check;
ALTER TABLE public.service_orders ADD CONSTRAINT service_orders_status_check
  CHECK (status IN (
    'pending',
    'offered',
    'accepted',
    'assigned_partner',
    'assigned_tech',
    'in_progress',
    'completed',
    'cancelled',
    'expired'
  ));

-- 6. Índices
CREATE INDEX IF NOT EXISTS idx_so_offered ON public.service_orders(status)
  WHERE status IN ('offered', 'expired');
CREATE INDEX IF NOT EXISTS idx_so_accepted_by ON public.service_orders(accepted_by);
CREATE INDEX IF NOT EXISTS idx_so_category ON public.service_orders(category);
CREATE INDEX IF NOT EXISTS idx_so_order_item ON public.service_orders(order_item_id);
CREATE INDEX IF NOT EXISTS idx_so_rating ON public.service_orders(rating);

-- 7. Preencher accepted_by com partner_id para OSs legadas já aceites
UPDATE public.service_orders
SET accepted_by = partner_id, accepted_at = COALESCE(completed_at, created_at)
WHERE partner_id IS NOT NULL AND accepted_by IS NULL;

-- 8. Triggers: started_at / cancelled_at / sync order_item
CREATE OR REPLACE FUNCTION public.so_timestamps_trigger()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'in_progress' AND OLD.status <> 'in_progress' AND NEW.started_at IS NULL THEN
    NEW.started_at := now();
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    NEW.cancelled_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_so_timestamps ON public.service_orders;
CREATE TRIGGER trg_so_timestamps
  BEFORE UPDATE ON public.service_orders
  FOR EACH ROW EXECUTE FUNCTION public.so_timestamps_trigger();

-- 9. Calcular valores financeiros quando completar
CREATE OR REPLACE FUNCTION public.so_calculate_financials()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
    IF NEW.commission_percentage IS NOT NULL AND COALESCE(NEW.total, 0) > 0 THEN
      NEW.commission_value := ROUND(NEW.total * NEW.commission_percentage / 100, 2);
      NEW.partner_value := NEW.total - NEW.commission_value;
    END IF;
    NEW.remaining_amount := GREATEST(COALESCE(NEW.total, 0) - COALESCE(NEW.amount_paid, 0), 0);
    IF NEW.payment_status IS NULL OR NEW.payment_status = 'pending' THEN
      IF NEW.remaining_amount = 0 AND NEW.total > 0 THEN
        NEW.payment_status := 'paid';
      ELSIF COALESCE(NEW.amount_paid, 0) > 0 THEN
        NEW.payment_status := 'partial';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_so_financials ON public.service_orders;
CREATE TRIGGER trg_so_financials
  BEFORE UPDATE ON public.service_orders
  FOR EACH ROW EXECUTE FUNCTION public.so_calculate_financials();

-- 10. Sync com order_item
CREATE OR REPLACE FUNCTION public.so_sync_order_item()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.order_item_id IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.order_items SET
    service_order_id = NEW.id,
    partner_id = COALESCE(NEW.accepted_by, NEW.partner_id),
    status = CASE NEW.status
      WHEN 'offered' THEN 'pendente'
      WHEN 'accepted' THEN 'em_andamento'
      WHEN 'in_progress' THEN 'em_andamento'
      WHEN 'completed' THEN 'pronto'
      WHEN 'cancelled' THEN 'cancelado'
      ELSE status
    END
  WHERE id = NEW.order_item_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_so_sync_order_item ON public.service_orders;
CREATE TRIGGER trg_so_sync_order_item
  AFTER UPDATE ON public.service_orders
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.so_sync_order_item();
