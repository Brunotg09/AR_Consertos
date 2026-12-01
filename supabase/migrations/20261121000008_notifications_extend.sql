/*
 * Expande os tipos de partner_notifications
 * Mantém os existentes + adiciona os novos do chat, planos, fichas, metas, garantia, pagamentos
 */

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'partner_notifications_type_check'
       AND conrelid = 'public.partner_notifications'::regclass
  ) THEN
    ALTER TABLE public.partner_notifications
      DROP CONSTRAINT partner_notifications_type_check;

    ALTER TABLE public.partner_notifications
      ADD CONSTRAINT partner_notifications_type_check
      CHECK (type IN (
        -- Ofertas e serviços (existentes)
        'service_offer', 'offer_accepted', 'offer_expired', 'service_update',
        'payment_registered', 'rating_received',

        -- Fichas
        'ficha_created', 'ficha_scheduled', 'ficha_completed',
        'ficha_cancelled', 'ficha_converted_to_so',

        -- Chat do parceiro
        'chat_admin_waiting', 'chat_admin_joined', 'chat_admin_closed',

        -- Planos e assinaturas
        'plan_upgraded', 'plan_downgraded', 'plan_expired', 'promo_ending',
        'subscription_payment_ok', 'subscription_payment_failed',
        'subscription_cancelled',

        -- Pagamentos
        'payment_received', 'payment_overdue', 'payment_refunded',

        -- Metas & Economia
        'goal_reached', 'savings_milestone', 'goal_created',

        -- IA
        'ai_limit_warning', 'ai_limit_exceeded',

        -- Garantia
        'warranty_generated', 'warranty_template_saved',

        -- Agendamento/Remarcação
        'schedule_changed', 'schedule_reminder'
      ));
  END IF;
END;
$$;

-- View helper: notificações não lidas por tipo
CREATE OR REPLACE VIEW public.v_partner_unread_notifications AS
SELECT
  n.partner_id,
  n.type,
  count(*) AS unread_count
FROM public.partner_notifications n
WHERE n.is_read = false
GROUP BY n.partner_id, n.type;

GRANT SELECT ON public.v_partner_unread_notifications TO authenticated;