-- ============================================================
-- Cancelamento de pedido simples pelo cliente (30/12)
--
-- O cliente precisa cancelar pedidos de produto abandonados no
-- checkout (paga depois / fechou o modal). O DELETE direto é
-- proibido por RLS (`admin_delete_orders` é admin-only), então o
-- cancelamento passa por uma RPC SECURITY DEFINER com todas as
-- guardas revalidadas no banco:
--   - só o dono do pedido (user_id = auth.uid());
--   - só status 'pendente';
--   - nenhum item 'pago'/'pago_parcial' (pagamento registrado exige
--     estorno/reembolso pelo admin, não cancelamento do cliente);
--   - nenhum item com OS vinculada (service_order_id IS NOT NULL —
--     OS tem fluxo próprio de parceiro/admin).
--
-- O DELETE dispara o CASCADE em order_items e o trigger de estorno
-- de estoque (devolve o estoque uma única vez, idempotente).
--
-- Idempotente (CREATE OR REPLACE, mesma assinatura).
-- ============================================================

CREATE OR REPLACE FUNCTION public.cancel_own_order(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_paid_count integer;
  v_os_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pedido não encontrado');
  END IF;

  IF v_order.user_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pedido não autorizado');
  END IF;

  IF v_order.status <> 'pendente' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Só é possível cancelar pedido pendente');
  END IF;

  SELECT count(*) INTO v_paid_count
  FROM public.order_items
  WHERE order_id = p_order_id
    AND payment_status IN ('pago', 'pago_parcial');

  IF v_paid_count > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pedido com pagamento registrado não pode ser cancelado por aqui');
  END IF;

  SELECT count(*) INTO v_os_count
  FROM public.order_items
  WHERE order_id = p_order_id
    AND service_order_id IS NOT NULL;

  IF v_os_count > 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Pedido com ordem de serviço não pode ser cancelado pelo cliente');
  END IF;

  DELETE FROM public.orders WHERE id = p_order_id;
  -- CASCADE remove os order_items; o trigger de estorno devolve o estoque 1×.

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_own_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_own_order(uuid) TO authenticated;

COMMENT ON FUNCTION public.cancel_own_order(uuid) IS
  'Cliente cancela pedido simples (dono + status pendente + sem itens pagos/parciais + sem OS vinculada). DELETE em cascade dispara o estorno de estoque. Somente authenticated.';
