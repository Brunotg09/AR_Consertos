-- ============================================================
-- MIGRATION: Preserva a taxa da plataforma em serviço próprio
-- Data: 2026-11-28
-- Descrição:
--   Em serviços criados pelo próprio parceiro (commission_percentage = 0),
--   o Mercado Pago cobra `application_fee` no split (10% no Básico, 4,49%
--   no Premium/Cortesia). O webhook agora grava esse valor em
--   service_orders.commission_value (e deriva partner_value) quando o
--   pagamento é aprovado.
--
--   O gatilho de conclusão, porém, recalculava
--   commission_value := total × commission_percentage / 100 — ou seja,
--   total × 0% = 0 — apagando a taxa registrada e fazendo o parceiro ver
--   100% do total como "valor a receber".
--
--   Mudança: só recalcula pelo percentual quando existe percentual (> 0).
--   Com 0% mantém o commission_value já persistido no pagamento e deriva
--   partner_value dele. Ofertas/comissão fixa continuam idênticas.
-- ============================================================

CREATE OR REPLACE FUNCTION public.so_calculate_financials()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
    IF NEW.commission_percentage IS NOT NULL AND COALESCE(NEW.total, 0) > 0 THEN
      -- Oferta / comissão fixa (> 0): recalcula pelo percentual.
      -- Serviço próprio (0%): preserva a taxa da plataforma já registrada
      -- no pagamento (não zera).
      IF COALESCE(NEW.commission_percentage, 0) > 0 THEN
        NEW.commission_value := ROUND(NEW.total * NEW.commission_percentage / 100, 2);
      END IF;
      NEW.partner_value := NEW.total - COALESCE(NEW.commission_value, 0);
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

COMMENT ON FUNCTION public.so_calculate_financials() IS
  'Na conclusão: recalcula comissão pelo percentual (>0), preserva a taxa da plataforma persistida no pagamento (0%) e deriva partner_value = total - commission_value.';
