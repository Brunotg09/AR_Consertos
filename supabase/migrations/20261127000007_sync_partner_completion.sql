/*
# Conclusão do parceiro sincroniza o pedido (order_items + orders)

`complete_partner_service` só marcava a OS como `completed`. O item de pedido
vinculado (`service_orders.order_item_id` / `order_items.service_order_id`)
ficava para trás — o admin via o item ainda "pendente" no /private/pedidos e o
status do pedido nunca avançava.

1. Ao concluir a OS, sincroniza o `order_items` vinculado:
   - `status`: pagamento `pago` → `'concluido'`, senão `'entregue'`
     (itens já `concluido` ou `cancelado` não são rebaixados);
   - `completed_at = now()` (se ainda vazio);
   - `warranty_expires_at` = 90 dias a partir da conclusão (se ainda vazio);
   - `diagnosis = COALESCE(NULLIF(diagnosis, ''), p_technical_report)`;
   - NÃO grava `updated_at` — a coluna não existe em `order_items`.

2. Recalcula `orders.status` = **menor** status entre os itens não-cancelados
   (pendente < orcamento_enviado < em_andamento < pronto < entregue <
   concluido), respeitando o trigger `trg_orders_status_validation`:
   - se o status atual já for igual ao recalculado, nada é escrito (o trigger
     só valida transições);
   - ao mudar para `concluido`/`entregue`, só grava se a pré-condição do
     trigger valer; caso contrário recua um degrau (`entregue`/`em_andamento`);
   - pedidos `cancelado` e itens `cancelado` não entram na conta.

Obs.: `complete_partner_service` é SECURITY DEFINER, então as atualizações
passam pelo RLS e pelos triggers normalmente (service_role/postgres).
*/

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
  v_order_item_id integer;
  v_order_id uuid;
  v_item_status text;
  v_order_status text;
  v_target_status text;
  v_has_completed_service boolean;
  v_has_unpaid_service boolean;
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

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  -- ============================================================
  -- 1. Sincroniza o item de pedido vinculado a esta OS
  -- ============================================================
  SELECT order_item_id INTO v_order_item_id
    FROM public.service_orders
   WHERE id = p_service_order_id;

  -- Fallback: alguns vínculos foram gravados só do lado do item
  IF v_order_item_id IS NULL THEN
    SELECT id INTO v_order_item_id
      FROM public.order_items
     WHERE service_order_id = p_service_order_id
     ORDER BY id
     LIMIT 1;
  END IF;

  IF v_order_item_id IS NOT NULL THEN
    SELECT status INTO v_item_status
      FROM public.order_items
     WHERE id = v_order_item_id;

    SELECT order_id INTO v_order_id
      FROM public.order_items
     WHERE id = v_order_item_id;

    -- Item cancelado não é tocado; item já concluído não é rebaixado
    IF v_item_status IS DISTINCT FROM 'cancelado' THEN
      UPDATE public.order_items SET
        status = CASE
          WHEN payment_status = 'pago' THEN 'concluido'
          WHEN v_item_status = 'concluido' THEN 'concluido'
          ELSE 'entregue'
        END,
        completed_at = COALESCE(completed_at, now()),
        warranty_expires_at = COALESCE(warranty_expires_at, now() + interval '90 days'),
        diagnosis = COALESCE(NULLIF(diagnosis, ''), p_technical_report)
      WHERE id = v_order_item_id;
    END IF;
  END IF;

  -- ============================================================
  -- 2. Recalcula orders.status = menor status dos itens
  -- ============================================================
  IF v_order_id IS NULL THEN
    RETURN TRUE;
  END IF;

  SELECT status INTO v_order_status
    FROM public.orders
   WHERE id = v_order_id;

  IF v_order_status IS NULL OR v_order_status = 'cancelado' THEN
    RETURN TRUE; -- pedido cancelado não é tocado
  END IF;

  SELECT status INTO v_target_status
    FROM public.order_items
   WHERE order_id = v_order_id
     AND status IS DISTINCT FROM 'cancelado'
   ORDER BY (CASE status
               WHEN 'pendente'          THEN 0
               WHEN 'orcamento_enviado' THEN 1
               WHEN 'em_andamento'      THEN 2
               WHEN 'pronto'            THEN 3
               WHEN 'entregue'          THEN 4
               WHEN 'concluido'         THEN 5
               ELSE 0
             END),
            id
   LIMIT 1;

  IF v_target_status IS NULL THEN
    RETURN TRUE; -- todos os itens cancelados
  END IF;

  -- Mesmo status atual → nada a escrever (o trigger só valida transições)
  IF v_target_status IS DISTINCT FROM v_order_status THEN
    -- Pré-condições exigidas por trg_orders_status_validation
    IF v_target_status = 'concluido' THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.order_items
         WHERE order_id = v_order_id
           AND item_type <> 'produto'
           AND status <> 'cancelado'
           AND payment_status IS DISTINCT FROM 'pago'
      ) INTO v_has_unpaid_service;

      IF COALESCE(v_has_unpaid_service, false) THEN
        v_target_status := 'entregue';
      END IF;
    END IF;

    IF v_target_status = 'entregue' THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.order_items
         WHERE order_id = v_order_id
           AND item_type = 'servico'
           AND completed_at IS NOT NULL
      ) INTO v_has_completed_service;

      IF NOT COALESCE(v_has_completed_service, false) THEN
        v_target_status := 'em_andamento';
      END IF;
    END IF;

    IF v_target_status IS DISTINCT FROM v_order_status THEN
      UPDATE public.orders
         SET status = v_target_status,
             updated_at = now()
       WHERE id = v_order_id
         AND status IS DISTINCT FROM v_target_status
         AND status <> 'cancelado';
    END IF;
  END IF;

  RETURN TRUE;
END;
$$;
