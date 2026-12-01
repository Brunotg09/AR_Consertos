/*
 * Template de Garantia Personalizado + Log de PDFs Gerados
 * Disponível apenas para Premium e Cortesia (validado na API)
 */

CREATE TABLE IF NOT EXISTS public.partner_warranty_templates (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id            uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  -- Branding
  logo_url              text,
  primary_color         text DEFAULT '#C9A84C',
  secondary_color       text DEFAULT '#0a0a0a',
  font_family           text DEFAULT 'system-ui',
  -- Textos
  company_name          text DEFAULT 'AR Consertos',
  company_cnpj          text,
  company_address       text,
  company_phone         text,
  company_email         text,
  warranty_title        text DEFAULT 'TERMO DE GARANTIA',
  warranty_intro        text DEFAULT 'Esta garantia cobre defeitos de fabricação e mão de obra...',
  warranty_terms        text DEFAULT '1. A garantia é válida por 90 dias a partir da data do serviço...',
  warranty_exclusions   text DEFAULT 'Não estão cobertos: danos por mau uso, queda, água, alterações...',
  footer_text           text DEFAULT 'Entre em contato para suporte.',
  -- Config
  validity_days         integer NOT NULL DEFAULT 90,
  show_qr_code          boolean NOT NULL DEFAULT true,
  qr_code_url           text, -- URL base para validação (ex: https://arconsertos.com/validar/)
  is_active             boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (partner_id)
);

ALTER TABLE public.partner_warranty_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "partner_own_warranty_template" ON public.partner_warranty_templates;
CREATE POLICY "partner_own_warranty_template" ON public.partner_warranty_templates
  FOR ALL
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  )
  WITH CHECK (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "admin_all_warranty_templates" ON public.partner_warranty_templates;
CREATE POLICY "admin_all_warranty_templates" ON public.partner_warranty_templates
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Trigger: updated_at
CREATE OR REPLACE FUNCTION public.touch_partner_warranty_template()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_partner_warranty_template_update ON public.partner_warranty_templates;
CREATE TRIGGER on_partner_warranty_template_update
  BEFORE UPDATE ON public.partner_warranty_templates
  FOR EACH ROW EXECUTE FUNCTION public.touch_partner_warranty_template();

-- ============================================================
-- Log de PDFs de Garantia Gerados
-- ============================================================
CREATE TABLE IF NOT EXISTS public.partner_warranty_pdfs (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id            uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  template_id           uuid REFERENCES public.partner_warranty_templates(id) ON DELETE SET NULL,
  source_type           text NOT NULL CHECK (source_type IN ('service_order', 'ficha')),
  source_id             uuid NOT NULL, -- service_orders.id OU partner_fichas.id
  client_name           text NOT NULL,
  client_cpf            text,
  client_phone          text,
  equipment             text,
  equipment_brand       text,
  equipment_model       text,
  service_date          timestamptz NOT NULL,
  warranty_expires_at   timestamptz NOT NULL,
  pdf_url               text NOT NULL, -- URL do storage (bucket warranties)
  pdf_size_bytes        integer,
  generated_by          text NOT NULL CHECK (generated_by IN ('partner', 'admin')),
  generated_by_id       uuid NOT NULL, -- user_id de quem gerou
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_warranty_pdfs_partner
  ON public.partner_warranty_pdfs(partner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_warranty_pdfs_source
  ON public.partner_warranty_pdfs(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_partner_warranty_pdfs_client
  ON public.partner_warranty_pdfs(client_cpf);

ALTER TABLE public.partner_warranty_pdfs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "partner_own_warranty_pdfs" ON public.partner_warranty_pdfs;
CREATE POLICY "partner_own_warranty_pdfs" ON public.partner_warranty_pdfs
  FOR SELECT
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "admin_all_warranty_pdfs" ON public.partner_warranty_pdfs;
CREATE POLICY "admin_all_warranty_pdfs" ON public.partner_warranty_pdfs
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());