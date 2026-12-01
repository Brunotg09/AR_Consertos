-- ============================================================================
-- MIGRATION: Personalização completa de tema (fundo, header, footer, cards, texto, botões)
-- Data: 2026-11-18
-- Estende site_settings para controle TOTAL de cores do site público.
-- ============================================================================

-- Novas colunas de personalização completa em site_settings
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
  ADD COLUMN IF NOT EXISTS text_muted text DEFAULT '#999999';

-- Garante que a constraint do active_theme inclua 'custom'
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

-- Reaplica políticas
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

-- Valores iniciais para registro id=1
INSERT INTO public.site_settings (id, active_theme, background_color, header_background, header_text, footer_background, footer_text, card_background, card_text, card_border, button_background, button_text, text_primary, text_muted)
VALUES (1, 'default', '#141414', '#111111', '#ffffff', '#0d1f2d', '#ffffff', '#111111', '#ffffff', '#ff0000', '#E30613', '#ffffff', '#ffffff', '#999999')
ON CONFLICT (id) DO UPDATE
SET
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
  text_muted = COALESCE(public.site_settings.text_muted, '#999999');

-- Observação: imagens (logo_url, banner_image_url) seguem no bucket público "banners" (pasta "site-assets/").
