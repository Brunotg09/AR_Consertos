-- Adiciona coluna address_data na tabela orders para armazenar endereços de serviço/entrega em JSON
ALTER TABLE orders ADD COLUMN IF NOT EXISTS address_data jsonb DEFAULT NULL;
