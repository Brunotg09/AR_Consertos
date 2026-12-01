-- Tornar client_user_id nullable na tabela subscriptions
-- Clientes podem existir sem conta auth (user_id = null)
ALTER TABLE subscriptions ALTER COLUMN client_user_id DROP NOT NULL;
