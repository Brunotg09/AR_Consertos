-- ============================================================
-- RESET COMPLETO DO SISTEMA DE PARCEIROS
-- Remove todos os dados de parceiros para recriar do zero.
-- NÃO toca em: orders, order_items, products, services, profiles
-- (apenas zera vínculos legados).
-- Rode no Supabase SQL Editor.
-- ============================================================

BEGIN;

-- 1. Notificações de parceiros
DELETE FROM public.partner_notifications;

-- 2. Push subscriptions (opcional — limpa para teste limpo)
DELETE FROM public.push_subscriptions;

-- 3. OSs do modo corrida: volta para pending e zera vínculos
--    (OS criadas via "Passar para Parceiro")
UPDATE public.service_orders
SET
  status = 'pending',
  accepted_by = NULL,
  accepted_at = NULL,
  offered_to = NULL,
  offered_at = NULL,
  offer_expires_at = NULL,
  started_at = NULL,
  cancelled_at = NULL,
  cancellation_reason = NULL,
  technical_report = NULL,
  before_photos = NULL,
  after_photos = NULL,
  signature_url = NULL,
  rating = NULL,
  review = NULL,
  rated_at = NULL,
  partner_id = NULL,
  category = NULL,
  commission_percentage = NULL,
  commission_value = NULL,
  partner_value = NULL,
  remaining_amount = NULL,
  mp_payment_ids = NULL,
  updated_at = now()
WHERE status IN ('offered', 'accepted', 'expired', 'assigned_partner', 'assigned_tech')
   OR accepted_by IS NOT NULL
   OR offered_to IS NOT NULL
   OR partner_id IS NOT NULL;

-- 4. Zera vínculos em order_items
UPDATE public.order_items
SET
  service_order_id = NULL,
  partner_id = NULL
WHERE service_order_id IS NOT NULL
   OR partner_id IS NOT NULL;

-- 5. Remove parceiros (por último — FKs já zeradas acima)
DELETE FROM public.partners;

-- 6. Limpa vínculos legados (roles e profiles)
DELETE FROM public.user_roles
WHERE role IN ('partner_gestor', 'partner_tech')
   OR partner_id IS NOT NULL;

UPDATE public.profiles
SET partner_id = NULL
WHERE partner_id IS NOT NULL;

COMMIT;

-- ============================================================
-- Verificação pós-reset
-- ============================================================
SELECT 'partners' AS tabela, count(*) AS restantes FROM public.partners
UNION ALL
SELECT 'partner_notifications', count(*) FROM public.partner_notifications
UNION ALL
SELECT 'push_subscriptions', count(*) FROM public.push_subscriptions
UNION ALL
SELECT 'user_roles (partner)', count(*) FROM public.user_roles WHERE role LIKE 'partner%' OR partner_id IS NOT NULL
UNION ALL
SELECT 'so com accepted_by', count(*) FROM public.service_orders WHERE accepted_by IS NOT NULL
UNION ALL
SELECT 'so com partner_id', count(*) FROM public.service_orders WHERE partner_id IS NOT NULL
UNION ALL
SELECT 'oi com service_order_id', count(*) FROM public.order_items WHERE service_order_id IS NOT NULL;
