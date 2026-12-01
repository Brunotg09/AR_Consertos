-- ============================================================
-- MIGRATION: Alterações em tabelas existentes para módulo Parceiros
-- Data: 2026-09-01
-- Descrição: Adicionar colunas partner_id em services e order_items
-- ============================================================

-- 1. Adicionar colunas na tabela services
ALTER TABLE services ADD COLUMN IF NOT EXISTS partner_id uuid REFERENCES partners(id) ON DELETE SET NULL;
ALTER TABLE services ADD COLUMN IF NOT EXISTS is_partner_service boolean DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_services_partner_id ON services(partner_id);

-- 2. Adicionar colunas na tabela order_items
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS partner_id uuid REFERENCES partners(id) ON DELETE SET NULL;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS service_order_id uuid REFERENCES service_orders(id) ON DELETE SET NULL;

-- 3. Adicionar coluna partner_id na tabela orders (para vincular ao parceiro responsável)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS partner_id uuid REFERENCES partners(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orders_partner_id ON orders(partner_id);
