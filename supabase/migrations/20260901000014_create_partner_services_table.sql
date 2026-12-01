-- Criar tabela separada para serviços de parceiros
CREATE TABLE IF NOT EXISTS partner_services (
  id bigserial PRIMARY KEY,
  service_id text UNIQUE NOT NULL,
  name text NOT NULL,
  description text,
  category text,
  type text DEFAULT 'convencional',
  price numeric,
  discount_percentage int DEFAULT 0,
  badge_garantia text DEFAULT 'GARANTIA 90 DIAS',
  icon_name text DEFAULT 'Wrench',
  images jsonb DEFAULT '[]'::jsonb,
  active boolean DEFAULT true,
  sort_order int DEFAULT 0,
  partner_id uuid REFERENCES partners(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE partner_services ENABLE ROW LEVEL SECURITY;

-- RLS: admin vê tudo
CREATE POLICY "admin_all_partner_services" ON partner_services
  FOR ALL USING (is_admin());

-- RLS: parceiro vê seus próprios
CREATE POLICY "partner_select_own_services" ON partner_services
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = partner_services.partner_id
    )
  );

CREATE POLICY "partner_insert_own_services" ON partner_services
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = partner_services.partner_id
    )
  );

CREATE POLICY "partner_update_own_services" ON partner_services
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = partner_services.partner_id
    )
  );

CREATE POLICY "partner_delete_own_services" ON partner_services
  FOR DELETE USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = partner_services.partner_id
    )
  );

-- RLS: anon pode ver ativos (para página pública)
CREATE POLICY "anon_select_active_partner_services" ON partner_services
  FOR SELECT USING (active = true);

-- Migrar dados existentes: serviços com partner_id para partner_services
INSERT INTO partner_services (service_id, name, description, category, type, price, discount_percentage, badge_garantia, icon_name, images, active, sort_order, partner_id)
SELECT service_id, name, description, category, type, price, discount_percentage, badge_garantia, icon_name, to_jsonb(images), active, sort_order, partner_id
FROM services
WHERE partner_id IS NOT NULL;

-- Remover coluna partner_id da tabela services
ALTER TABLE services DROP COLUMN IF EXISTS partner_id;
