-- Simplify order status system
-- New statuses: pendente, orcamento_enviado, em_andamento, pronto, entregue, concluido, cancelado
-- Removed: aguardando_orcamento, confirmado, pronta (replaced by pronto)

-- 1. Migrate existing data BEFORE changing constraints
-- Convert 'pronta' to 'pronto'
UPDATE orders SET status = 'pronto' WHERE status = 'pronta';
UPDATE order_items SET status = 'pronto' WHERE status = 'pronta';

-- Convert 'confirmado' to 'em_andamento'
UPDATE orders SET status = 'em_andamento' WHERE status = 'confirmado';
UPDATE order_items SET status = 'em_andamento' WHERE status = 'confirmado';

-- Convert 'aguardando_orcamento' to 'pendente'
UPDATE orders SET status = 'pendente' WHERE status = 'aguardando_orcamento';
UPDATE order_items SET status = 'pendente' WHERE status = 'aguardando_orcamento';

-- 2. Drop existing CHECK constraints
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE order_items DROP CONSTRAINT IF EXISTS order_items_status_check;

-- 3. Add new CHECK constraints with simplified statuses
ALTER TABLE orders ADD CONSTRAINT orders_status_check
  CHECK (status IN ('pendente', 'orcamento_enviado', 'em_andamento', 'pronto', 'entregue', 'concluido', 'cancelado'));

ALTER TABLE order_items ADD CONSTRAINT order_items_status_check
  CHECK (status IN ('pendente', 'orcamento_enviado', 'em_andamento', 'pronto', 'entregue', 'concluido', 'cancelado'));

-- 4. Update default status for new orders
ALTER TABLE orders ALTER COLUMN status SET DEFAULT 'pendente';
ALTER TABLE order_items ALTER COLUMN status SET DEFAULT 'pendente';
