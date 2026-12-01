-- ============================================================
-- FIX: Checkout subscriptions + service_orders RLS
--
-- Problem 1: subscriptions table has no INSERT policy.
-- Checkout (line 375-398 of checkout/page.tsx) tries to INSERT
-- subscriptions for partner services with intervals, but RLS
-- blocks with 403 because only SELECT/UPDATE policies exist.
--
-- Problem 2: service_orders table has no client INSERT policy.
-- Checkout (line 415) tries to INSERT service_orders as
-- authenticated client, but only gestor INSERT policy exists.
--
-- Problem 3: client SELECT on service_orders only joins via
-- order_id. For subscription-only services (no order), the
-- client can't see their own service_orders.
-- ============================================================

-- 1. Allow authenticated clients to INSERT their own subscriptions
DROP POLICY IF EXISTS "client_insert_own_subs" ON public.subscriptions;
CREATE POLICY "client_insert_own_subs" ON public.subscriptions
  FOR INSERT TO authenticated
  WITH CHECK (
    client_user_id = auth.uid()
    OR client_id IN (SELECT id FROM clientes WHERE user_id = auth.uid())
  );

-- 2. Allow authenticated clients to INSERT service_orders for their own orders or subscriptions
DROP POLICY IF EXISTS "client_insert_own_so" ON public.service_orders;
CREATE POLICY "client_insert_own_so" ON public.service_orders
  FOR INSERT TO authenticated
  WITH CHECK (
    -- Linked to their order
    EXISTS (
      SELECT 1 FROM orders
      WHERE orders.id = service_orders.order_id
      AND orders.user_id = auth.uid()
    )
    -- Or linked to their subscription
    OR EXISTS (
      SELECT 1 FROM subscriptions
      WHERE subscriptions.id = service_orders.subscription_id
      AND (
        subscriptions.client_user_id = auth.uid()
        OR subscriptions.client_id IN (SELECT id FROM clientes WHERE user_id = auth.uid())
      )
    )
  );

-- 3. Allow clients to see service_orders linked to their subscriptions (not just orders)
DROP POLICY IF EXISTS "client_select_own_so" ON public.service_orders;
CREATE POLICY "client_select_own_so" ON public.service_orders
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM orders
      WHERE orders.id = service_orders.order_id
      AND orders.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM subscriptions
      WHERE subscriptions.id = service_orders.subscription_id
      AND (
        subscriptions.client_user_id = auth.uid()
        OR subscriptions.client_id IN (SELECT id FROM clientes WHERE user_id = auth.uid())
      )
    )
  );

-- 4. Allow clients to see service_order_photos linked to their subscriptions
DROP POLICY IF EXISTS "client_select_own_photos" ON public.service_order_photos;
CREATE POLICY "client_select_own_photos" ON public.service_order_photos
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM service_orders so
      JOIN orders o ON o.id = so.order_id
      WHERE so.id = service_order_photos.service_order_id
      AND o.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM service_orders so
      JOIN subscriptions s ON s.id = so.subscription_id
      WHERE so.id = service_order_photos.service_order_id
      AND (
        s.client_user_id = auth.uid()
        OR s.client_id IN (SELECT id FROM clientes WHERE user_id = auth.uid())
      )
    )
  );
