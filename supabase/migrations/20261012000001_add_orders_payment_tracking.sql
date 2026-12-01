-- Rastreamento de pagamento de PEDIDOS DE PRODUTO via Mercado Pago
-- mp_payment_id: id do pagamento no MP, usado pelo webhook para idempotência
-- (evita marcar o pedido como pago duas vezes se o webhook chegar duplicado)

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS mp_payment_id text;

CREATE INDEX IF NOT EXISTS idx_orders_mp_payment ON public.orders(mp_payment_id);

COMMENT ON COLUMN public.orders.mp_payment_id IS
  'ID do pagamento Mercado Pago associado a este pedido (usado para idempotência do webhook)';
