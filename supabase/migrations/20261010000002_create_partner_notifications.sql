-- ============================================================
-- MIGRATION: Tabela de notificações in-app dos parceiros
-- Data: 2026-10-10
-- ============================================================

CREATE TABLE IF NOT EXISTS public.partner_notifications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id       uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  type             text NOT NULL CHECK (type IN (
                     'service_offer',
                     'offer_accepted',
                     'offer_expired',
                     'service_update',
                     'payment_registered',
                     'rating_received'
                   )),
  title            text NOT NULL,
  message          text NOT NULL,
  service_order_id uuid REFERENCES public.service_orders(id) ON DELETE SET NULL,
  data             jsonb,
  is_read          boolean NOT NULL DEFAULT false,
  read_at          timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_notifications_partner_id
  ON public.partner_notifications(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_notifications_is_read
  ON public.partner_notifications(is_read);
CREATE INDEX IF NOT EXISTS idx_partner_notifications_created_at
  ON public.partner_notifications(created_at DESC);

ALTER TABLE public.partner_notifications ENABLE ROW LEVEL SECURITY;

-- Parceiro vê apenas suas notificações
CREATE POLICY "partner_select_own_notifications"
  ON public.partner_notifications FOR SELECT
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Parceiro marca como lida (apenas as suas)
CREATE POLICY "partner_update_own_notifications"
  ON public.partner_notifications FOR UPDATE
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  )
  WITH CHECK (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

-- Admin pode tudo
CREATE POLICY "admin_full_access_notifications"
  ON public.partner_notifications FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
