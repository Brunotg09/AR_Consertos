-- ============================================================
-- MIGRATION: Assinaturas — parceiro designado por visita
-- partner_id → assigned_partner_id (nullable)
-- Data: 2026-10-10
-- ============================================================

-- 1. Renomear coluna (preserva dados)
ALTER TABLE public.subscriptions
  RENAME COLUMN partner_id TO assigned_partner_id;

-- 2. Tornar opcional (não depende de parceiro fixo)
ALTER TABLE public.subscriptions
  ALTER COLUMN assigned_partner_id DROP NOT NULL;

-- 3. Renomear índice
ALTER TABLE public.subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_partner_id_fkey;
ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_assigned_partner_id_fkey
  FOREIGN KEY (assigned_partner_id) REFERENCES public.partners(id) ON DELETE SET NULL;

DROP INDEX IF EXISTS idx_sub_partner;
CREATE INDEX IF NOT EXISTS idx_sub_assigned_partner
  ON public.subscriptions(assigned_partner_id);

-- 4. Ajustar policies RLS que referenciam partner_id em subscriptions
DROP POLICY IF EXISTS "gestor_select_own_partner_subs" ON public.subscriptions;
DROP POLICY IF EXISTS "gestor_update_own_partner_subs" ON public.subscriptions;

CREATE POLICY "gestor_select_own_partner_subs" ON public.subscriptions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.role = 'partner_gestor'
        AND ur.partner_id = subscriptions.assigned_partner_id
    )
  );

CREATE POLICY "gestor_update_own_partner_subs" ON public.subscriptions
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      WHERE ur.user_id = auth.uid()
        AND ur.role = 'partner_gestor'
        AND ur.partner_id = subscriptions.assigned_partner_id
    )
  );

-- 5. Ajustar cron de assinaturas que usava partner_id
CREATE OR REPLACE FUNCTION public.generate_subscription_os()
RETURNS int AS $$
DECLARE
  v_sub RECORD;
  v_count int := 0;
  v_next_month date;
  v_profile profiles%ROWTYPE;
  v_address text;
  v_sched_date timestamptz;
BEGIN
  FOR v_sub IN
    SELECT s.*
    FROM public.subscriptions s
    WHERE s.status = 'active'
      AND s.next_billing <= CURRENT_DATE + INTERVAL '5 days'
      AND s.assigned_partner_id IS NOT NULL
  LOOP
    SELECT * INTO v_profile FROM public.profiles WHERE id = v_sub.client_user_id;

    IF v_profile.address IS NOT NULL THEN
      v_address := COALESCE(v_profile.address->>'rua', '') || ', ' ||
                   COALESCE(v_profile.address->>'numero', '') || ' - ' ||
                   COALESCE(v_profile.address->>'bairro', '') || ', ' ||
                   COALESCE(v_profile.address->>'localidade', '') || '/' ||
                   COALESCE(v_profile.address->>'uf', '');
    ELSE
      v_address := 'Endereço não cadastrado';
    END IF;

    v_sched_date := make_date(
      EXTRACT(YEAR FROM v_sub.next_billing)::int,
      EXTRACT(MONTH FROM v_sub.next_billing)::int,
      v_sub.billing_day
    )::timestamptz;

    INSERT INTO public.service_orders (
      subscription_id, partner_id, accepted_by, client_name, client_cpf,
      client_phone, address, scheduled_date, status
    ) VALUES (
      v_sub.id,
      v_sub.assigned_partner_id,
      v_sub.assigned_partner_id,
      COALESCE(v_profile.full_name, 'Cliente'),
      NULL,
      v_profile.phone,
      v_address,
      v_sched_date,
      'accepted'
    );

    v_next_month := v_sub.next_billing + INTERVAL '1 month';

    UPDATE public.subscriptions
    SET next_billing = v_next_month, updated_at = now()
    WHERE id = v_sub.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
