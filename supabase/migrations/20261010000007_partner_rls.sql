-- ============================================================
-- MIGRATION: RLS do novo modelo de parceiros (PF + corrida)
-- Data: 2026-10-10
-- ============================================================

-- 1. partners: parceiro lê/edita seu próprio registro; admin tudo
DROP POLICY IF EXISTS "gestor_read_own_partner" ON public.partners;
DROP POLICY IF EXISTS "admin_full_access_partners" ON public.partners;

CREATE POLICY "admin_full_access_partners" ON public.partners
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "partner_select_self" ON public.partners
  FOR SELECT USING (user_id = auth.uid());

CREATE POLICY "partner_update_self" ON public.partners
  FOR UPDATE USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- 2. service_orders: parceiro vê/atualiza OSs que aceitou
DROP POLICY IF EXISTS "gestor_select_own_partner_so" ON public.service_orders;
DROP POLICY IF EXISTS "gestor_update_own_partner_so" ON public.service_orders;
DROP POLICY IF EXISTS "gestor_insert_own_partner_so" ON public.service_orders;
DROP POLICY IF EXISTS "tech_select_own_so" ON public.service_orders;
DROP POLICY IF EXISTS "tech_update_own_so" ON public.service_orders;
DROP POLICY IF EXISTS "admin_full_access_so" ON public.service_orders;
DROP POLICY IF EXISTS "client_select_own_so" ON public.service_orders;

CREATE POLICY "admin_full_access_so" ON public.service_orders
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "partner_select_own_so" ON public.service_orders
  FOR SELECT USING (
    accepted_by IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

CREATE POLICY "partner_update_own_so" ON public.service_orders
  FOR UPDATE USING (
    accepted_by IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  )
  WITH CHECK (
    accepted_by IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

CREATE POLICY "client_select_own_so" ON public.service_orders
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = service_orders.order_id AND o.user_id = auth.uid()
    )
  );

-- 3. service_order_photos: parceiro gerencia fotos das OSs que aceitou
DROP POLICY IF EXISTS "gestor_select_own_partner_photos" ON public.service_order_photos;
DROP POLICY IF EXISTS "tech_select_own_photos" ON public.service_order_photos;
DROP POLICY IF EXISTS "tech_insert_own_photos" ON public.service_order_photos;
DROP POLICY IF EXISTS "admin_full_access_so_photos" ON public.service_order_photos;
DROP POLICY IF EXISTS "client_select_own_photos" ON public.service_order_photos;

CREATE POLICY "admin_full_access_so_photos" ON public.service_order_photos
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "partner_all_own_so_photos" ON public.service_order_photos
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.service_orders so
      WHERE so.id = service_order_photos.service_order_id
        AND so.accepted_by IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.service_orders so
      WHERE so.id = service_order_photos.service_order_id
        AND so.accepted_by IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
    )
  );

CREATE POLICY "client_select_own_photos" ON public.service_order_photos
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.service_orders so
      JOIN public.orders o ON o.id = so.order_id
      WHERE so.id = service_order_photos.service_order_id
        AND o.user_id = auth.uid()
    )
  );

-- 4. subscriptions: policies usam assigned_partner_id (já ajustadas na mig 5);
--    garantir admin via is_admin()
DROP POLICY IF EXISTS "admin_full_access_subscriptions" ON public.subscriptions;
CREATE POLICY "admin_full_access_subscriptions" ON public.subscriptions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 5. payment_history (criada na migração de pagamentos; RLS condicional)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'payment_history'
  ) THEN
    EXECUTE $pol$
      ALTER TABLE public.payment_history ENABLE ROW LEVEL SECURITY;
    $pol$;
  END IF;
END $$;
