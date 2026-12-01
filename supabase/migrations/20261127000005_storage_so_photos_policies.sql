-- ============================================================
-- MIGRATION: Policies do Storage para as fotos da OS
-- Data: 2026-11-27
--
-- PROBLEMA QUE ESTA MIGRATION CORRIGE:
--   O bucket 'service-order-photos' é privado e as policies existentes
--   (20260901000005) usam o modelo ANTIGO:
--     * upload liberado para user_roles.role = 'partner_tech'  (role que
--       não existe mais — hoje o parceiro é partners.user_id = auth.uid())
--     * path esperado no formato {orderId}/...  (hoje é so/{orderId}/...)
--   Resultado: TODO upload do parceiro era barrado com HTTP 400
--   "new row violates row-level security policy".
--
-- O QUE ESTA MIGRATION FAZ:
--   1) cria public.can_access_service_order(uuid):
--      dono da OS (accepted_by/partner_id), membro da equipe
--      (service_team_members), cliente do pedido ou admin;
--   2) recria as policies de INSERT/SELECT/DELETE do bucket com o
--      path atual so/{service_order_id}/{arquivo};
--   3) dá acesso total ao admin.
--
-- O bucket continua PRIVADO — para exibir as fotos o app usa URL assinada
-- (createSignedUrl), igual já faz em app/private/parceiros/[id]/os/[orderId].
-- ============================================================

-- ------------------------------------------------------------
-- 1) Helper: quem pode acessar os arquivos de uma OS
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_access_service_order(p_so_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_partner uuid;
BEGIN
  IF p_so_id IS NULL OR v_uid IS NULL THEN
    RETURN false;
  END IF;

  IF public.is_admin() THEN
    RETURN true;
  END IF;

  SELECT p.id INTO v_partner
  FROM public.partners p
  WHERE p.user_id = v_uid
  LIMIT 1;

  IF v_partner IS NOT NULL THEN
    -- Dono da OS
    IF EXISTS (
      SELECT 1 FROM public.service_orders so
      WHERE so.id = p_so_id
        AND (so.accepted_by = v_partner OR so.partner_id = v_partner)
    ) THEN
      RETURN true;
    END IF;

    -- Membro da equipe (Oferta v2 + Equipe e Valores)
    IF EXISTS (
      SELECT 1 FROM public.service_team_members stm
      WHERE stm.service_order_id = p_so_id
        AND stm.partner_id = v_partner
    ) THEN
      RETURN true;
    END IF;
  END IF;

  -- Cliente do pedido
  IF EXISTS (
    SELECT 1
    FROM public.service_orders so
    JOIN public.orders o ON o.id = so.order_id
    WHERE so.id = p_so_id
      AND o.user_id = v_uid
  ) THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

GRANT EXECUTE ON FUNCTION public.can_access_service_order(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 2) Remove as policies do modelo antigo
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "tech_upload_so_photos" ON storage.objects;
DROP POLICY IF EXISTS "admin_read_all_so_photos" ON storage.objects;
DROP POLICY IF EXISTS "gestor_read_partner_so_photos" ON storage.objects;
DROP POLICY IF EXISTS "tech_read_own_so_photos" ON storage.objects;
DROP POLICY IF EXISTS "client_read_own_so_photos" ON storage.objects;
DROP POLICY IF EXISTS "partner_upload_service_photos" ON storage.objects;
DROP POLICY IF EXISTS "partner_read_service_photos" ON storage.objects;
DROP POLICY IF EXISTS "partner_delete_service_photos" ON storage.objects;
DROP POLICY IF EXISTS "admin_all_service_photos" ON storage.objects;

-- ------------------------------------------------------------
-- 3) Policies novas (path: so/{service_order_id}/{arquivo})
-- ------------------------------------------------------------
CREATE POLICY "partner_upload_service_photos" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'service-order-photos'
    AND (storage.foldername(name))[1] = 'so'
    AND public.can_access_service_order(
      CASE
        WHEN (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN ((storage.foldername(name))[2])::uuid
        ELSE NULL
      END
    )
  );

CREATE POLICY "partner_read_service_photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'service-order-photos'
    AND (storage.foldername(name))[1] = 'so'
    AND public.can_access_service_order(
      CASE
        WHEN (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN ((storage.foldername(name))[2])::uuid
        ELSE NULL
      END
    )
  );

CREATE POLICY "partner_delete_service_photos" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'service-order-photos'
    AND (storage.foldername(name))[1] = 'so'
    AND public.can_access_service_order(
      CASE
        WHEN (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN ((storage.foldername(name))[2])::uuid
        ELSE NULL
      END
    )
  );

-- Admin: acesso total
CREATE POLICY "admin_all_service_photos" ON storage.objects
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ------------------------------------------------------------
-- 4) Limpeza dos arquivos de diagnóstico
-- ------------------------------------------------------------
-- NÃO usar DELETE FROM storage.objects aqui: o Supabase bloqueia com
-- "Direct deletion from storage tables is not allowed" (trigger
-- storage.protect_delete()). A limpeza é feita pela Storage API.
-- (os arquivos so/diag/* do diagnóstico já foram removidos via API)
