/*
 * Clientes do Parceiro (isolados — cada parceiro vê só os seus)
 */

CREATE TABLE IF NOT EXISTS public.partner_clients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id      uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  full_name       text NOT NULL,
  cpf             text,
  phone           text,
  email           text,
  address         jsonb,
  notes           text,
  tags            text[] DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (partner_id, cpf)
);

CREATE INDEX IF NOT EXISTS idx_partner_clients_partner
  ON public.partner_clients(partner_id);
CREATE INDEX IF NOT EXISTS idx_partner_clients_cpf
  ON public.partner_clients(cpf);
CREATE INDEX IF NOT EXISTS idx_partner_clients_tags
  ON public.partner_clients USING GIN(tags);

ALTER TABLE public.partner_clients ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "partner_own_clients" ON public.partner_clients;
CREATE POLICY "partner_own_clients" ON public.partner_clients
  FOR ALL
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  )
  WITH CHECK (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "admin_all_partner_clients" ON public.partner_clients;
CREATE POLICY "admin_all_partner_clients" ON public.partner_clients
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Trigger: updated_at
CREATE OR REPLACE FUNCTION public.touch_partner_client()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_partner_client_update ON public.partner_clients;
CREATE TRIGGER on_partner_client_update
  BEFORE UPDATE ON public.partner_clients
  FOR EACH ROW EXECUTE FUNCTION public.touch_partner_client();