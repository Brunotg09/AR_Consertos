-- ============================================================
-- MIGRATION: Storage bucket para fotos de OS de campo
-- Data: 2026-09-01
-- Descrição: Bucket service-order-photos com policies de acesso
-- ============================================================

-- 1. Criar bucket privado para fotos de OS
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'service-order-photos',
  'service-order-photos',
  false,
  10485760,  -- 10MB
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
ON CONFLICT (id) DO NOTHING;

-- 2. Policy: Técnicos podem fazer upload de fotos
CREATE POLICY "tech_upload_so_photos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'service-order-photos'
    AND EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'partner_tech'
    )
  );

-- 3. Policy: Admin pode ver todas as fotos
CREATE POLICY "admin_read_all_so_photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'service-order-photos'
    AND EXISTS (
      SELECT 1 FROM user_roles
      WHERE user_id = auth.uid()
      AND role = 'admin'
    )
  );

-- 4. Policy: Gestor pode ver fotos das OSs do seu partner
CREATE POLICY "gestor_read_partner_so_photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'service-order-photos'
    AND EXISTS (
      SELECT 1 FROM service_orders so
      JOIN user_roles ur ON ur.partner_id = so.partner_id
      WHERE ur.user_id = auth.uid()
      AND ur.role = 'partner_gestor'
      AND (storage.foldername(name))[1] = so.id::text
    )
  );

-- 5. Policy: Técnico pode ver fotos das suas próprias OSs
CREATE POLICY "tech_read_own_so_photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'service-order-photos'
    AND EXISTS (
      SELECT 1 FROM service_orders so
      WHERE so.technician_id = auth.uid()
      AND (storage.foldername(name))[1] = so.id::text
    )
  );

-- 6. Policy: Cliente pode ver fotos das OSs vinculadas aos seus pedidos
CREATE POLICY "client_read_own_so_photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'service-order-photos'
    AND EXISTS (
      SELECT 1 FROM service_orders so
      JOIN orders o ON o.id = so.order_id
      WHERE o.user_id = auth.uid()
      AND (storage.foldername(name))[1] = so.id::text
    )
  );
