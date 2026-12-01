-- Adicionar service_id na tabela subscriptions para vincular ao serviço prestado
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS service_id text;

-- Criar index para buscas por serviço
CREATE INDEX IF NOT EXISTS idx_sub_service_id ON subscriptions(service_id);
