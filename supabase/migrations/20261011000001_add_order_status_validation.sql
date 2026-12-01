-- Enforça no SERVIDOR as regras de transição de status dos pedidos
-- (hoje só existiam no JavaScript do painel admin — contornáveis via UPDATE direto).
--
-- Regras (espelham app/private/pedidos/page.tsx):
--   * 'entregue'  → exige AO MENOS UM item de serviço (item_type='servico') com completed_at preenchido
--   * 'concluido' → exige que TODOS os itens não-produto (serviços) estejam com payment_status = 'pago'
--
-- Fluxo: pendente → orcamento_enviado → em_andamento → pronto → entregue → concluido
--        (cancelado pode ocorrer em qualquer fase — não é validado aqui)

-- ============================================================
-- 1. Função de validação (BEFORE UPDATE em orders)
-- ============================================================
CREATE OR REPLACE FUNCTION public.validate_order_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_has_completed_service boolean;
  v_has_unpaid_service boolean;
BEGIN
  -- Só valida quando o status realmente mudou
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  -- 'entregue' → o serviço precisa estar realizado (completed_at preenchido)
  IF NEW.status = 'entregue' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.order_items
      WHERE order_id = NEW.id
        AND item_type = 'servico'
        AND completed_at IS NOT NULL
    ) INTO v_has_completed_service;

    IF NOT COALESCE(v_has_completed_service, false) THEN
      RAISE EXCEPTION
        'Para marcar como Entregue, o serviço deve estar concluído primeiro';
    END IF;
  END IF;

  -- 'concluido' → pagamento precisa estar confirmado em todos os serviços
  -- (exclui itens de produto e itens cancelados, que não devem travar a finalização)
  IF NEW.status = 'concluido' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.order_items
      WHERE order_id = NEW.id
        AND item_type <> 'produto'
        AND status <> 'cancelado'
        AND payment_status IS DISTINCT FROM 'pago'
    ) INTO v_has_unpaid_service;

    IF COALESCE(v_has_unpaid_service, false) THEN
      RAISE EXCEPTION
        'Para marcar como Concluído, todos os serviços devem estar pagos';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================
-- 2. Trigger associado
-- ============================================================
DROP TRIGGER IF EXISTS trg_orders_status_validation ON public.orders;
CREATE TRIGGER trg_orders_status_validation
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_order_status_transition();

-- ============================================================
-- 3. Expor a função para o role authenticated (o Supabase a chama
--    automaticamente via trigger; o GRANT cobre chamadas diretas)
-- ============================================================
GRANT EXECUTE ON FUNCTION public.validate_order_status_transition() TO authenticated;
