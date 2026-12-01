-- ============================================================
-- MIGRATION: Criação de tabelas do módulo Parceiros
-- Data: 2026-09-01
-- Descrição: partners, user_roles, partner_technicians,
--            service_orders, subscriptions, service_order_photos
-- ============================================================

-- 1. Tabela de Empresas Parceiras
CREATE TABLE IF NOT EXISTS partners (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  cnpj          text NOT NULL UNIQUE,
  email         text NOT NULL,
  phone         text,
  address       jsonb,
  active        boolean DEFAULT true,
  notes         text,
  created_at    timestamptz DEFAULT now(),
  updated_at    timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partners_cnpj ON partners(cnpj);
CREATE INDEX IF NOT EXISTS idx_partners_active ON partners(active);

-- 2. Tabela de Roles de Usuários
CREATE TYPE user_role_type AS ENUM (
  'admin',
  'partner_gestor',
  'partner_tech',
  'client'
);

CREATE TABLE IF NOT EXISTS user_roles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role          user_role_type NOT NULL,
  partner_id    uuid REFERENCES partners(id) ON DELETE CASCADE,
  created_at    timestamptz DEFAULT now(),
  UNIQUE(user_id, role)
);

CREATE INDEX IF NOT EXISTS idx_user_roles_user_id ON user_roles(user_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_partner_id ON user_roles(partner_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_role ON user_roles(role);

-- 3. Tabela de Técnicos Vinculados a Parceiros
CREATE TABLE IF NOT EXISTS partner_technicians (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id    uuid NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  cpf           text NOT NULL,
  active        boolean DEFAULT true,
  created_at    timestamptz DEFAULT now(),
  UNIQUE(partner_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_partner_tech_partner_id ON partner_technicians(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_tech_user_id ON partner_technicians(user_id);
CREATE INDEX IF NOT EXISTS idx_partner_tech_cpf ON partner_technicians(cpf);

-- 4. Tabela de Assinaturas Recorrentes
CREATE TABLE IF NOT EXISTS subscriptions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_user_id  uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  partner_id      uuid NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  title           text NOT NULL,
  description     text,
  monthly_value   decimal(10,2) NOT NULL,
  billing_day     int NOT NULL CHECK (billing_day BETWEEN 1 AND 28),
  status          text DEFAULT 'active'
                  CHECK (status IN ('active', 'paused', 'overdue', 'cancelled')),
  start_date      date NOT NULL,
  next_billing    date NOT NULL,
  notes           text,
  created_at      timestamptz DEFAULT now(),
  updated_at      timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sub_client ON subscriptions(client_user_id);
CREATE INDEX IF NOT EXISTS idx_sub_partner ON subscriptions(partner_id);
CREATE INDEX IF NOT EXISTS idx_sub_status ON subscriptions(status);
CREATE INDEX IF NOT EXISTS idx_sub_next_billing ON subscriptions(next_billing);

-- 5. Tabela de Ordens de Serviço de Campo
CREATE TABLE IF NOT EXISTS service_orders (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id          uuid REFERENCES orders(id) ON DELETE SET NULL,
  subscription_id   uuid REFERENCES subscriptions(id) ON DELETE SET NULL,
  partner_id        uuid NOT NULL REFERENCES partners(id) ON DELETE RESTRICT,
  technician_id     uuid REFERENCES profiles(id) ON DELETE SET NULL,
  client_name       text NOT NULL,
  client_cpf        text,
  client_phone      text,
  address           text NOT NULL,
  latitude          decimal(10,8),
  longitude         decimal(11,8),
  scheduled_date    timestamptz NOT NULL,
  status            text DEFAULT 'pending'
                    CHECK (status IN (
                      'pending',
                      'assigned_partner',
                      'assigned_tech',
                      'in_progress',
                      'completed',
                      'cancelled'
                    )),
  tech_notes        text,
  photos            jsonb DEFAULT '[]',
  client_signature  text,
  checked_in_at     timestamptz,
  completed_at      timestamptz,
  created_at        timestamptz DEFAULT now(),
  updated_at        timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_so_partner_id ON service_orders(partner_id);
CREATE INDEX IF NOT EXISTS idx_so_technician_id ON service_orders(technician_id);
CREATE INDEX IF NOT EXISTS idx_so_status ON service_orders(status);
CREATE INDEX IF NOT EXISTS idx_so_scheduled_date ON service_orders(scheduled_date);
CREATE INDEX IF NOT EXISTS idx_so_order_id ON service_orders(order_id);
CREATE INDEX IF NOT EXISTS idx_so_subscription_id ON service_orders(subscription_id);

-- 6. Tabela de Fotos das OSs de Campo
CREATE TABLE IF NOT EXISTS service_order_photos (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_order_id  uuid NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
  url               text NOT NULL,
  photo_type        text NOT NULL CHECK (photo_type IN ('before', 'after')),
  uploaded_at       timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_so_photos_order ON service_order_photos(service_order_id);

-- 7. Trigger para updated_at automático nas novas tabelas
CREATE OR REPLACE FUNCTION update_partners_timestamp()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER partners_updated_at
  BEFORE UPDATE ON partners
  FOR EACH ROW EXECUTE FUNCTION update_partners_timestamp();

CREATE TRIGGER subscriptions_updated_at
  BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_partners_timestamp();

CREATE TRIGGER service_orders_updated_at
  BEFORE UPDATE ON service_orders
  FOR EACH ROW EXECUTE FUNCTION update_partners_timestamp();
