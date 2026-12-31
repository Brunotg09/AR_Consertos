-- ============================================================
-- Preço autoritativo do produto COM desconto (30/12)
--
-- O trigger `trg_enforce_order_item_price` substituía o preço do carrinho
-- pelo `products.price` cru, IGNORANDO `discount_percentage`. A vitrine
-- exibe e cobra o preço com desconto, mas o item nascia com o preço base:
-- cliente pagava R$ 136,00 (68 × 2) num pedido cujo total era R$ 125,12
-- (62,56 × 2, produto com 8% off).
--
-- Agora o preço autoritativo = price × (1 - discount_percentage/100),
-- arredondado em 2 casas — idêntico a `effectiveProductPrice()` em
-- src/lib/mercadopago-payment.ts (usado por /api/mercadopago/pay e
-- /historico). Sem isso, o checkout (que recalcula o total a partir do
-- preço SALVO em order_items) diverge da rota de pagamento.
--
-- Idempotente (CREATE OR REPLACE da mesma assinatura).
-- ============================================================

CREATE OR REPLACE FUNCTION public.enforce_authoritative_order_item_price()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_real_price numeric;
BEGIN
  -- Se for produto, o preço SEMPRE vem da tabela oficial products,
  -- com o desconto cadastrado aplicado (o preço exibido/pago na vitrine).
  IF NEW.item_type = 'produto' THEN
    SELECT CASE
             WHEN COALESCE(discount_percentage, 0) > 0
               THEN round(price * (1 - discount_percentage / 100), 2)
             ELSE price
           END
      INTO v_real_price
      FROM public.products
     WHERE id = NEW.item_id::integer;

    IF v_real_price IS NOT NULL THEN
      NEW.price := v_real_price;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.enforce_authoritative_order_item_price() IS
  'Força o preço autoritativo em itens de produto: products.price com discount_percentage aplicado (mesmo preço da vitrine). Fecha o exploit de R$ 1,00 e mantém o desconto consistente entre carrinho, pedido e Mercado Pago.';
