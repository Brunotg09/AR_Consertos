-- ============================================================
-- STORAGE RLS POLICIES - SECURITY HARDENING (DOCUMENTATION ONLY)
-- Data: 2026-11-24
--
-- ⚠️ IMPORTANTE: Estas policies NÃO podem ser criadas via migration SQL
-- porque `storage.objects` é uma tabela de sistema do Supabase (owner: postgres).
--
-- 👉 COMO APLICAR: Configure as policies abaixo no **Supabase Dashboard**:
--   Storage → Buckets → [bucket-name] → Policies
--
-- Regras gerais:
-- 1. Apenas usuários autenticados podem upload
-- 2. Parceiro só acessa próprios arquivos (pasta /partner_id/ ou /so/{orderId}/)
-- 3. Admin acessa tudo
-- 4. Validação de MIME type e tamanho no código da aplicação (src/lib/security.ts)
-- ============================================================

-- ============================================================
-- BUCKET: service-order-photos
-- Fotos de OS (antes/depois) + assinaturas digitais
-- Estrutura: so/{orderId}/{timestamp}-{random}.webp
-- MIME types permitidos: image/jpeg, image/png, image/webp, image/gif
-- Max file size: 5MB
-- ============================================================

/*
-- Policy: Parceiro pode fazer upload na própria pasta
CREATE POLICY "partner_upload_service_photos"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'service-order-photos'
  AND (storage.foldername(name))[1] = 'so'
  AND EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.user_id = auth.uid()
    AND p.id::text = (storage.foldername(name))[2]
  )
);

-- Policy: Parceiro pode ler próprias fotos
CREATE POLICY "partner_read_service_photos"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'service-order-photos'
  AND (storage.foldername(name))[1] = 'so'
  AND EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.user_id = auth.uid()
    AND p.id::text = (storage.foldername(name))[2]
  )
);

-- Policy: Parceiro pode deletar próprias fotos
CREATE POLICY "partner_delete_service_photos"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'service-order-photos'
  AND (storage.foldername(name))[1] = 'so'
  AND EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.user_id = auth.uid()
    AND p.id::text = (storage.foldername(name))[2]
  )
);

-- Policy: Admin acesso total
CREATE POLICY "admin_all_service_photos"
ON storage.objects
FOR ALL
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());
*/

-- ============================================================
-- BUCKET: partner-logos
-- Logos dos parceiros para template de garantia
-- Estrutura: partners/{partnerId}/logo.webp
-- MIME types permitidos: image/jpeg, image/png, image/webp
-- Max file size: 5MB
-- ============================================================

/*
-- Policy: Parceiro pode fazer upload do próprio logo
CREATE POLICY "partner_upload_logo"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'partner-logos'
  AND (storage.foldername(name))[1] = 'partners'
  AND EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.user_id = auth.uid()
    AND p.id::text = (storage.foldername(name))[2]
  )
);

-- Policy: Parceiro pode ler próprio logo
CREATE POLICY "partner_read_logo"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'partner-logos'
  AND (storage.foldername(name))[1] = 'partners'
  AND EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.user_id = auth.uid()
    AND p.id::text = (storage.foldername(name))[2]
  )
);

-- Policy: Parceiro pode atualizar/deletar próprio logo
CREATE POLICY "partner_update_logo"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'partner-logos'
  AND (storage.foldername(name))[1] = 'partners'
  AND EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.user_id = auth.uid()
    AND p.id::text = (storage.foldername(name))[2]
  )
);

CREATE POLICY "partner_delete_logo"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'partner-logos'
  AND (storage.foldername(name))[1] = 'partners'
  AND EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.user_id = auth.uid()
    AND p.id::text = (storage.foldername(name))[2]
  )
);

-- Policy: Admin acesso total
CREATE POLICY "admin_all_logos"
ON storage.objects
FOR ALL
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());
*/

-- ============================================================
-- BUCKET: banners
-- Banners do sistema (admin only)
-- MIME types permitidos: image/jpeg, image/png, image/webp
-- ============================================================

/*
-- Policy: Apenas admin pode gerenciar banners
CREATE POLICY "admin_banners_all"
ON storage.objects
FOR ALL
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

-- Policy: Leitura pública de banners (para exibição no site)
CREATE POLICY "public_read_banners"
ON storage.objects
FOR SELECT
TO anon, authenticated
USING (bucket_id = 'banners');
*/

-- ============================================================
-- NOTAS DE CONFIGURAÇÃO NO SUPABASE DASHBOARD
-- ============================================================

/*
PASSO A PASSO PARA CONFIGURAR NO SUPABASE DASHBOARD:

1. Acesse: https://supabase.com/dashboard/project/SEU_PROJECT_ID/storage

2. Para cada bucket (service-order-photos, partner-logos, banners):
   - Clique no bucket → "Policies" → "New Policy"
   
3. CONFIGURAÇÕES POR BUCKET:

   📁 service-order-photos (pasta: so/{orderId}/)
   - INSERT: authenticated, check: bucket_id='service-order-photos' AND foldername[1]='so' AND foldername[2]=partner_id
   - SELECT: authenticated, same check
   - DELETE: authenticated, same check
   - ALL (admin): check is_admin()

   📁 partner-logos (pasta: partners/{partnerId}/)
   - INSERT: authenticated, check foldername[1]='partners' AND foldername[2]=partner_id
   - SELECT: authenticated, same check
   - UPDATE/DELETE: authenticated, same check
   - ALL (admin): check is_admin()

   📁 banners
   - ALL (admin): check is_admin()
   - SELECT (public): bucket_id='banners'

3. VALIDAÇÃO DE ARQUIVOS (código da aplicação - src/lib/security.ts):
   - MIME types permitidos: image/jpeg, image/png, image/webp, image/gif
   - Max file size: 5MB
   - Conversão automática para WebP no upload
   - Validação de magic bytes no servidor

4. ESTRUTURA DE PASTAS ESPERADA:
   service-order-photos/
   └── so/
       └── {orderId}/
           ├── {timestamp}-{random}.webp (antes)
           ├── {timestamp}-{random}.webp (depois)
           └── signature-{timestamp}.webp

   partner-logos/
   └── partners/
       └── {partnerId}/
           └── logo.webp

   banners/
   └── {timestamp}-{random}.webp
*/

-- ============================================================
-- FIM - POLICIES DE STORAGE DEVEM SER CRIADAS VIA DASHBOARD
-- ============================================================