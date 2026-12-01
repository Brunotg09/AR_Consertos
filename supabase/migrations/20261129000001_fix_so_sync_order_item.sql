-- ============================================================
-- MIGRATION: Sincronização completa OS → order_item + order
-- Data: 2026-11-29 (v2)
-- Descrição:
--   O trigger `so_sync_order_item` antigo só atualizava status/completed_at.
--   Agora sincroniza TUDO que o /historico precisa:
--   - status → 'concluido' (era 'pronto')
--   - completed_at
--   - payment_status, amount_paid, payment_method, remaining_amount
--   - Atualiza order pai quando todos itens concluídos
-- ============================================================

CREATE OR REPLACE FUNCTION public.so_sync_order_item()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_order_id uuid;
  v_all_items_done boolean;
  v_all_services_paid boolean;
BEGIN
  IF NEW.order_item_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Sincroniza order_item com service_order
  UPDATE public.order_items SET
    service_order_id = NEW.id,
    partner_id = COALESCE(NEW.accepted_by, NEW.partner_id),
    status = CASE NEW.status
      WHEN 'offered' THEN 'pendente'
      WHEN 'accepted' THEN 'em_andamento'
      WHEN 'in_progress' THEN 'em_andamento'
      WHEN 'completed' THEN 'concluido'
      WHEN 'cancelled' THEN 'cancelado'
      ELSE status
    END,
    completed_at = CASE WHEN NEW.status = 'completed' THEN NEW.completed_at ELSE completed_at END,
    payment_status = NEW.payment_status,
    amount_paid = NEW.amount_paid,
    payment_method = NEW.payment_method,
    remaining_amount = NEW.remaining_amount
  WHERE id = NEW.order_item_id;

  -- Busca o order_id do order_item
  SELECT order_id INTO v_order_id FROM public.order_items WHERE id = NEW.order_item_id;

  -- Atualiza o order pai se todos os itens estiverem concluídos
  IF v_order_id IS NOT NULL AND NEW.status = 'completed' THEN
    -- Verifica se todos os itens de serviço estão concluidos
    SELECT NOT EXISTS (
      SELECT 1 FROM public.order_items oi
      WHERE oi.order_id = v_order_id
        AND oi.item_type = 'servico'
        AND oi.status <> 'concluido'
    ) INTO v_all_items_done;

    -- Verifica se itens de produto estão pagos/entregues
    IF v_all_items_done THEN
      SELECT NOT EXISTS (
        SELECT 1 FROM public.order_items oi
        WHERE oi.order_id = v_order_id
          AND oi.item_type = 'produto'
          AND oi.payment_status <> 'paid'
          AND oi.status NOT IN ('concluido', 'entregue')
      ) INTO v_all_services_paid;

      IF v_all_services_paid THEN
        UPDATE public.orders SET
          status = 'concluido',
          updated_at = now()
        WHERE id = v_order_id;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.so_sync_order_item() IS
  'Sincroniza service_orders → order_items + orders. Na conclusão: status=concluido, completed_at, payment_status, amount_paid, payment_method, remaining_amount. Atualiza order pai quando todos itens concluídos.';