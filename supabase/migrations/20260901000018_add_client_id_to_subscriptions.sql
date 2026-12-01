-- ============================================================
-- Migração 18: client_id em subscriptions + RLS client_id
-- ============================================================

-- 1. Adicionar client_id (FK → clientes) na tabela subscriptions
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS client_id int REFERENCES clientes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_sub_client_id ON subscriptions(client_id);

-- 2. Atualizar política RLS do client para incluir client_id como fallback
DROP POLICY IF EXISTS "client_select_own_subs" ON subscriptions;

CREATE POLICY "client_select_own_subs" ON subscriptions
  FOR SELECT TO authenticated
  USING (
    client_user_id = auth.uid()
    OR client_id IN (SELECT id FROM clientes WHERE user_id = auth.uid())
  );
