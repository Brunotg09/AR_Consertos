-- ============================================================
-- FIX: Corrigir RLS policy de services para permitir acesso anônimo
-- Data: 2026-09-01
-- Problema: Home page (Server Component) roda como anon, mas a policy
--           não incluía o role anon explicitamente
-- ============================================================

-- Remover políticas anteriores de services que podem estar incorretas
DROP POLICY IF EXISTS "public_select_active_services" ON services;
DROP POLICY IF EXISTS "admin_select_all_services" ON services;
DROP POLICY IF EXISTS "Leitura publica de produtos" ON services;

-- Política correta: anon e authenticated podem ver serviços ativos
CREATE POLICY "public_select_active_services" ON services
  FOR SELECT TO anon, authenticated
  USING (active = true);

-- Admin pode ver todos os serviços (incluindo inativos)
CREATE POLICY "admin_select_all_services" ON services
  FOR ALL TO authenticated
  USING (
    EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin')
  );
