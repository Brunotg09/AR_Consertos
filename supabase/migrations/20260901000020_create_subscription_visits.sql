-- Tabela de histórico de visitas da assinatura
-- Cada registro representa uma visita mensal agendada/realizada
CREATE TABLE IF NOT EXISTS subscription_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  visit_date date NOT NULL,
  status text DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'missed', 'cancelled')),
  service_order_id uuid REFERENCES service_orders(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(subscription_id, visit_date)
);

CREATE INDEX IF NOT EXISTS idx_sv_subscription ON subscription_visits(subscription_id);
CREATE INDEX IF NOT EXISTS idx_sv_visit_date ON subscription_visits(visit_date);
CREATE INDEX IF NOT EXISTS idx_sv_status ON subscription_visits(status);

-- RLS
ALTER TABLE subscription_visits ENABLE ROW LEVEL SECURITY;

-- Admin acesso total
CREATE POLICY "admin_full_access_sv" ON subscription_visits
  FOR ALL TO authenticated USING (is_admin()) WITH CHECK (is_admin());

-- Gestor vê visitas do seu partner
CREATE POLICY "gestor_select_sv" ON subscription_visits
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM subscriptions s
      JOIN user_roles ur ON ur.partner_id = s.partner_id
      WHERE s.id = subscription_visits.subscription_id
      AND ur.user_id = auth.uid()
      AND ur.role = 'partner_gestor'
    )
  );

-- Trigger updated_at
CREATE OR REPLACE FUNCTION update_sv_timestamp()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER subscription_visits_updated_at
  BEFORE UPDATE ON subscription_visits
  FOR EACH ROW EXECUTE FUNCTION update_sv_timestamp();
