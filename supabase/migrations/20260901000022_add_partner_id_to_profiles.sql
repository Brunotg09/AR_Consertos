-- Adicionar partner_id na tabela profiles para linkar usuário ao parceiro
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS partner_id uuid REFERENCES partners(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_profiles_partner_id ON profiles(partner_id);
