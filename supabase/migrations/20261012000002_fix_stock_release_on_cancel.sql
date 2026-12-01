-- Liberação de estoque ao cancelar/remover item de PRODUTO.
--
-- Três problemas corrigidos aqui:
--
-- 1. ESTORNO NÃO ACONTECIA PARA CLIENTE COMUM
--    O trigger original era SECURITY INVOKER, e a RLS de `products` (UPDATE)
--    é admin-only ("Admin update produtos" USING (is_admin())). Quando um
--    cliente comum apagava/cancelava um pedido, o UPDATE em products era
--    filtrado pela RLS e o estoque NÃO voltava.
--    -> Agora é SECURITY DEFINER: estorna independente do papel de quem
--       disparou a transação.
--
-- 2. CANCELAR ITEM PELO PAINEL NÃO DEVOLVIA ESTOQUE
--    O trigger só observava `order_items.payment_status`, mas o painel admin
--    cancela alterando `order_items.status`.
--    -> Passa a estornar quando `status` OU `payment_status` transiciona para
--       'cancelado' (um único IF: se ambos mudarem na mesma atualização, o
--       estorno acontece uma vez só).
--
-- 3. ESTORNO EM DOBRO AO DELETAR
--    Em DELETE o estorno era incondicional. Se o item já estava 'cancelado'
--    (estoque já devolvido), apagar o pedido estornava OUTRA vez — era a
--    causa do estoque voltar MAIOR do que o valor original.
--    -> Em DELETE, só estorna se o item ainda não estava cancelado.
--
-- Com este trigger como única fonte de estorno, o código NÃO deve chamar
-- `release_stock`/`managed_increment_stock` junto com cancelar/deletar.

CREATE OR REPLACE FUNCTION public.estornar_estoque_cancelamento()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Só produtos consumem estoque.
  IF OLD.item_type <> 'produto' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    -- Idempotente: item já cancelado significa que o estoque já foi devolvido.
    IF COALESCE(OLD.status, 'pendente') <> 'cancelado'
       AND COALESCE(OLD.payment_status, 'pendente') <> 'cancelado' THEN
      UPDATE public.products
      SET stock = stock + OLD.quantity
      WHERE id = CAST(OLD.item_id AS integer);
    END IF;
  ELSIF TG_OP = 'UPDATE'
    AND (
      (NEW.status = 'cancelado' AND OLD.status IS DISTINCT FROM 'cancelado')
      OR (NEW.payment_status = 'cancelado' AND OLD.payment_status IS DISTINCT FROM 'cancelado')
    ) THEN
    UPDATE public.products
    SET stock = stock + OLD.quantity
    WHERE id = CAST(OLD.item_id AS integer);
  END IF;

  RETURN NEW;
END;
$$;

-- O trigger `on_cancel_or_delete_item` (AFTER UPDATE OR DELETE ON order_items)
-- já aponta para esta função — o REPLACE acima basta.
