-- ============================================================================
-- EXECUTE ESTE ARQUIVO NO SUPABASE SQL EDITOR (dashboard.supabase.com)
-- Cria todas as colunas de personalização de tema que faltam
-- ============================================================================

-- 1. Colunas de marca (logo/banner/cores)
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS primary_color text DEFAULT '#C9A84C',
  ADD COLUMN IF NOT EXISTS accent_color text DEFAULT '#E30613',
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS banner_image_url text;

-- 2. Colunas de cores completas do site
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS background_color text DEFAULT '#141414',
  ADD COLUMN IF NOT EXISTS header_background text DEFAULT '#111111',
  ADD COLUMN IF NOT EXISTS header_text text DEFAULT '#ffffff',
  ADD COLUMN IF NOT EXISTS footer_background text DEFAULT '#0d1f2d',
  ADD COLUMN IF NOT EXISTS footer_text text DEFAULT '#ffffff',
  ADD COLUMN IF NOT EXISTS card_background text DEFAULT '#111111',
  ADD COLUMN IF NOT EXISTS card_text text DEFAULT '#ffffff',
  ADD COLUMN IF NOT EXISTS card_border text DEFAULT '#ff0000',
  ADD COLUMN IF NOT EXISTS button_background text DEFAULT '#E30613',
  ADD COLUMN IF NOT EXISTS button_text text DEFAULT '#ffffff',
  ADD COLUMN IF NOT EXISTS text_primary text DEFAULT '#ffffff',
  ADD COLUMN IF NOT EXISTS text_muted text DEFAULT '#999999',
  ADD COLUMN IF NOT EXISTS icon_color text DEFAULT '#fafafa',
  ADD COLUMN IF NOT EXISTS services_color text DEFAULT '#E30613',
  ADD COLUMN IF NOT EXISTS inverter_color text DEFAULT '#8B5CF6';

-- 3. Permite tema "custom"
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'site_settings_active_theme_check'
      AND conrelid = 'public.site_settings'::regclass
  ) THEN
    ALTER TABLE public.site_settings DROP CONSTRAINT site_settings_active_theme_check;
  END IF;
END $$;

ALTER TABLE public.site_settings
  ADD CONSTRAINT site_settings_active_theme_check
  CHECK (active_theme IN ('default', 'black_friday', 'christmas', 'custom'));

-- 4. Políticas de acesso
DROP POLICY IF EXISTS "Leitura pública das configurações do site" ON public.site_settings;
CREATE POLICY "Leitura pública das configurações do site"
  ON public.site_settings FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Apenas admins podem atualizar configurações" ON public.site_settings;
CREATE POLICY "Apenas admins podem atualizar configurações"
  ON public.site_settings FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 5. Registro inicial
INSERT INTO public.site_settings (id, active_theme, primary_color, accent_color, background_color, header_background, header_text, footer_background, footer_text, card_background, card_text, card_border, button_background, button_text, text_primary, text_muted, icon_color, services_color, inverter_color)
VALUES (1, 'default', '#C9A84C', '#E30613', '#141414', '#111111', '#ffffff', '#0d1f2d', '#ffffff', '#111111', '#ffffff', '#ff0000', '#E30613', '#ffffff', '#ffffff', '#999999', '#fafafa', '#E30613', '#8B5CF6')
ON CONFLICT (id) DO UPDATE SET
  primary_color = COALESCE(public.site_settings.primary_color, '#C9A84C'),
  accent_color = COALESCE(public.site_settings.accent_color, '#E30613'),
  background_color = COALESCE(public.site_settings.background_color, '#141414'),
  header_background = COALESCE(public.site_settings.header_background, '#111111'),
  header_text = COALESCE(public.site_settings.header_text, '#ffffff'),
  footer_background = COALESCE(public.site_settings.footer_background, '#0d1f2d'),
  footer_text = COALESCE(public.site_settings.footer_text, '#ffffff'),
  card_background = COALESCE(public.site_settings.card_background, '#111111'),
  card_text = COALESCE(public.site_settings.card_text, '#ffffff'),
  card_border = COALESCE(public.site_settings.card_border, '#ff0000'),
  button_background = COALESCE(public.site_settings.button_background, '#E30613'),
  button_text = COALESCE(public.site_settings.button_text, '#ffffff'),
  text_primary = COALESCE(public.site_settings.text_primary, '#ffffff'),
  text_muted = COALESCE(public.site_settings.text_muted, '#999999'),
  icon_color = COALESCE(public.site_settings.icon_color, '#fafafa'),
  services_color = COALESCE(public.site_settings.services_color, '#E30613'),
  inverter_color = COALESCE(public.site_settings.inverter_color, '#8B5CF6');

-- Pronto! As colunas agora existem e o painel vai funcionar.
