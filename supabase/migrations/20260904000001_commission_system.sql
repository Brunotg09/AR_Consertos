-- ============================================================
-- MIGRATION: Sistema de Comissão para Parceiros
-- Data: 2026-09-04
-- Descrição: Campos financeiros em partners e service_orders,
--            RPC de cálculo de comissão, RLS updates
-- ============================================================

-- ============================================================
-- 1. COLUNA commission_percentage NA TABELA partners
-- ============================================================
ALTER TABLE partners
  ADD COLUMN IF NOT EXISTS commission_percentage numeric DEFAULT 30;

COMMENT ON COLUMN partners.commission_percentage IS 'Percentual de comissão do parceiro (0-100). Admin configurable.';

-- ============================================================
-- 2. COLUNAS FINANCEIRAS EM service_orders
-- ============================================================
ALTER TABLE service_orders
  ADD COLUMN IF NOT EXISTS total numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_value numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS partner_value numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS payment_status text DEFAULT 'pendente'
    CHECK (payment_status IN ('pendente', 'pago_parcial', 'pago', 'cancelado')),
  ADD COLUMN IF NOT EXISTS amount_paid numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payments jsonb DEFAULT '[]';

COMMENT ON COLUMN service_orders.total IS 'Valor total da OS';
COMMENT ON COLUMN service_orders.commission_value IS 'Valor da comissão (total × commission_percentage / 100)';
COMMENT ON COLUMN service_orders.partner_value IS 'Valor líquido do parceiro (total - commission_value)';
COMMENT ON COLUMN service_orders.payment_method IS 'Método de pagamento: dinheiro, pix, cartao';
COMMENT ON COLUMN service_orders.payment_status IS 'Status do pagamento: pendente, pago_parcial, pago, cancelado';
COMMENT ON COLUMN service_orders.amount_paid IS 'Valor já pago';
COMMENT ON COLUMN service_orders.payments IS 'Histórico de pagamentos [{date, amount, method, note}]';

-- ============================================================
-- 3. RPC: CALCULAR COMISSÃO DO PARCEIRO
-- ============================================================
CREATE OR REPLACE FUNCTION calculate_partner_commission(p_service_order_id uuid)
RETURNS boolean AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_partner partners%ROWTYPE;
  v_commission_pct numeric;
BEGIN
  -- Buscar a OS
  SELECT * INTO v_so FROM service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  -- Buscar o parceiro e sua comissão
  SELECT * INTO v_partner FROM partners WHERE id = v_so.partner_id;
  IF v_partner IS NULL THEN
    RAISE EXCEPTION 'Parceiro não encontrado';
  END IF;

  v_commission_pct := COALESCE(v_partner.commission_percentage, 30);

  -- Calcular valores
  UPDATE service_orders
  SET
    commission_value = ROUND(v_so.total * v_commission_pct / 100, 2),
    partner_value = v_so.total - ROUND(v_so.total * v_commission_pct / 100, 2),
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 4. RPC: REGISTRAR PAGAMENTO EM OS
-- ============================================================
CREATE OR REPLACE FUNCTION register_so_payment(
  p_service_order_id uuid,
  p_amount numeric,
  p_method text,
  p_note text DEFAULT NULL
) RETURNS boolean AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_new_amount_paid numeric;
  v_new_payment_status text;
  v_payment_entry jsonb;
BEGIN
  -- Buscar a OS
  SELECT * INTO v_so FROM service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  -- Validar valor
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor do pagamento deve ser maior que zero';
  END IF;

  -- Criar registro de pagamento
  v_payment_entry := jsonb_build_object(
    'date', now()::text,
    'amount', p_amount,
    'method', p_method,
    'note', p_note
  );

  -- Calcular novo total pago
  v_new_amount_paid := COALESCE(v_so.amount_paid, 0) + p_amount;

  -- Determinar status
  IF v_new_amount_paid >= COALESCE(v_so.total, 0) AND COALESCE(v_so.total, 0) > 0 THEN
    v_new_payment_status := 'pago';
    v_new_amount_paid := COALESCE(v_so.total, 0);
  ELSIF v_new_amount_paid > 0 THEN
    v_new_payment_status := 'pago_parcial';
  ELSE
    v_new_payment_status := 'pendente';
  END IF;

  -- Atualizar OS
  UPDATE service_orders
  SET
    amount_paid = v_new_amount_paid,
    payment_status = v_new_payment_status,
    payment_method = p_method,
    payments = COALESCE(payments, '[]'::jsonb) || v_payment_entry,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 5. RLS: Admin pode UPDATE commission_percentage em partners
-- ============================================================
-- A política "admin_full_access_partners" já cobre ALL (incluindo UPDATE),
-- então não precisa criar política adicional para isso.

-- ============================================================
-- 6. RLS: Admin + partner_gestor podem UPDATE campos financeiros em service_orders
-- ============================================================
-- As políticas "admin_full_access_so" e "gestor_update_own_partner_so"
-- já cobrem UPDATE em service_orders para admin e gestor respectivamente.

-- ============================================================
-- 7. INDEX PARA performance de queries financeiras
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_so_payment_status ON service_orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_so_partner_completed ON service_orders(partner_id, status) WHERE status = 'completed';
