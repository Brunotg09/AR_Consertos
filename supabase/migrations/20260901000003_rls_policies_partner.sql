-- ============================================================
-- MIGRATION: RLS Policies para módulo Parceiros (Multi-Tenant)
-- Data: 2026-09-01
-- Descrição: Row Level Security com isolamento por partner_id
-- ============================================================

-- Habilitar RLS nas novas tabelas
ALTER TABLE partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_technicians ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_order_photos ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- POLÍTICAS: partners
-- ============================================================

-- Admin pode tudo
CREATE POLICY "admin_full_access_partners" ON partners
  FOR ALL USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- Gestor do parceiro pode ler sua própria empresa
CREATE POLICY "gestor_read_own_partner" ON partners
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = partners.id
    )
  );

-- ============================================================
-- POLÍTICAS: user_roles
-- ============================================================

-- Admin pode tudo
CREATE POLICY "admin_full_access_roles" ON user_roles
  FOR ALL USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- Gestor pode ver usuários do seu partner
CREATE POLICY "gestor_select_own_partner_users" ON user_roles
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM user_roles ur
      WHERE ur.user_id = auth.uid()
      AND ur.role = 'partner_gestor'
      AND ur.partner_id = user_roles.partner_id
    )
  );

-- Gestor pode criar usuários no seu partner
CREATE POLICY "gestor_insert_own_partner_users" ON user_roles
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM user_roles ur
      WHERE ur.user_id = auth.uid()
      AND ur.role = 'partner_gestor'
      AND ur.partner_id = user_roles.partner_id
    )
  );

-- Gestor pode atualizar usuários do seu partner
CREATE POLICY "gestor_update_own_partner_users" ON user_roles
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM user_roles ur
      WHERE ur.user_id = auth.uid()
      AND ur.role = 'partner_gestor'
      AND ur.partner_id = user_roles.partner_id
    )
  );

-- ============================================================
-- POLÍTICAS: partner_technicians
-- ============================================================

-- Admin pode tudo
CREATE POLICY "admin_full_access_partner_tech" ON partner_technicians
  FOR ALL USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- Gestor pode ver técnicos do seu partner
CREATE POLICY "gestor_see_own_techs" ON partner_technicians
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = partner_technicians.partner_id
    )
  );

-- Gestor pode criar técnicos no seu partner
CREATE POLICY "gestor_insert_own_techs" ON partner_technicians
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = partner_technicians.partner_id
    )
  );

-- Gestor pode atualizar técnicos do seu partner
CREATE POLICY "gestor_update_own_techs" ON partner_technicians
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = partner_technicians.partner_id
    )
  );

-- Técnico pode ver seu próprio registro
CREATE POLICY "tech_see_own_record" ON partner_technicians
  FOR SELECT USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_tech'
    )
  );

-- ============================================================
-- POLÍTICAS: service_orders
-- ============================================================

-- Admin pode tudo
CREATE POLICY "admin_full_access_so" ON service_orders
  FOR ALL USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- Gestor pode ver OSs do seu partner
CREATE POLICY "gestor_select_own_partner_so" ON service_orders
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = service_orders.partner_id
    )
  );

-- Gestor pode atualizar OSs do seu partner (delegar técnicos)
CREATE POLICY "gestor_update_own_partner_so" ON service_orders
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = service_orders.partner_id
    )
  );

-- Gestor pode inserir OSs no seu partner
CREATE POLICY "gestor_insert_own_partner_so" ON service_orders
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = service_orders.partner_id
    )
  );

-- Técnico pode ver suas OSs atribuídas
CREATE POLICY "tech_select_own_so" ON service_orders
  FOR SELECT USING (
    technician_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_tech'
    )
  );

-- Técnico pode atualizar suas OSs (check-in, completar)
CREATE POLICY "tech_update_own_so" ON service_orders
  FOR UPDATE USING (
    technician_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_tech'
    )
  );

-- Cliente pode ver OSs vinculadas ao seu pedido
CREATE POLICY "client_select_own_so" ON service_orders
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM orders
      WHERE orders.id = service_orders.order_id
      AND orders.user_id = auth.uid()
    )
  );

-- ============================================================
-- POLÍTICAS: subscriptions
-- ============================================================

-- Admin pode tudo
CREATE POLICY "admin_full_access_subscriptions" ON subscriptions
  FOR ALL USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- Gestor pode ver assinaturas do seu partner
CREATE POLICY "gestor_select_own_partner_subs" ON subscriptions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = subscriptions.partner_id
    )
  );

-- Gestor pode atualizar assinaturas do seu partner
CREATE POLICY "gestor_update_own_partner_subs" ON subscriptions
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_gestor'
      AND partner_id = subscriptions.partner_id
    )
  );

-- Cliente pode ver suas próprias assinaturas
CREATE POLICY "client_select_own_subs" ON subscriptions
  FOR SELECT USING (
    client_user_id = auth.uid()
  );

-- ============================================================
-- POLÍTICAS: service_order_photos
-- ============================================================

-- Admin pode tudo
CREATE POLICY "admin_full_access_so_photos" ON service_order_photos
  FOR ALL USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- Gestor pode ver fotos das OSs do seu partner
CREATE POLICY "gestor_select_own_partner_photos" ON service_order_photos
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM service_orders so
      JOIN user_roles ur ON ur.partner_id = so.partner_id
      WHERE ur.user_id = auth.uid()
      AND ur.role = 'partner_gestor'
      AND so.id = service_order_photos.service_order_id
    )
  );

-- Técnico pode ver fotos das suas próprias OSs
CREATE POLICY "tech_select_own_photos" ON service_order_photos
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM service_orders so
      WHERE so.id = service_order_photos.service_order_id
      AND so.technician_id = auth.uid()
    )
  );

-- Técnico pode inserir fotos nas suas OSs
CREATE POLICY "tech_insert_own_photos" ON service_order_photos
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM service_orders so
      WHERE so.id = service_order_photos.service_order_id
      AND so.technician_id = auth.uid()
    )
  );

-- Cliente pode ver fotos das OSs vinculadas aos seus pedidos
CREATE POLICY "client_select_own_photos" ON service_order_photos
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM service_orders so
      JOIN orders o ON o.id = so.order_id
      WHERE so.id = service_order_photos.service_order_id
      AND o.user_id = auth.uid()
    )
  );

-- ============================================================
-- POLÍTICAS: policies atualizadas para tabelas existentes
-- ============================================================

-- Services: admin pode ver todos (incluindo inativos), público vê apenas ativos
DROP POLICY IF EXISTS "Leitura publica de produtos" ON services;
CREATE POLICY "public_select_active_services" ON services
  FOR SELECT USING (active = true);

CREATE POLICY "admin_select_all_services" ON services
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

-- Orders: admin pode ver todos
CREATE POLICY "admin_select_all_orders" ON orders
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );

CREATE POLICY "admin_update_all_orders" ON orders
  FOR UPDATE USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );
