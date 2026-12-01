-- 1. Novas colunas de personalização em site_settings
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS primary_color text DEFAULT '#C9A84C',
  ADD COLUMN IF NOT EXISTS accent_color text DEFAULT '#E30613',
  ADD COLUMN IF NOT EXISTS logo_url text,
  ADD COLUMN IF NOT EXISTS banner_image_url text;

-- 2. Permite o tema "custom" (personalizado) além dos presets default/black_friday/christmas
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

-- 3. Política de leitura pública já existe; escrita continua restrita a admins (site_settings ALL para admin)
-- Reaplica/garante políticas para não quebrar o que já existe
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

-- 4. Registro inicial com valores de marca (caso a linha id=1 ainda não tenha as colunas preenchidas)
INSERT INTO public.site_settings (id, active_theme, primary_color, accent_color)
VALUES (1, 'default', '#C9A84C', '#E30613')
ON CONFLICT (id) DO UPDATE
SET
  primary_color = COALESCE(public.site_settings.primary_color, '#C9A84C'),
  accent_color = COALESCE(public.site_settings.accent_color, '#E30613');

-- Observação: imagens (logo_url, banner_image_url) são enviadas via Supabase Storage
-- no bucket público "banners" (pasta "site-assets/"). Crie o bucket público "banners"
-- no painel do Supabase se ainda não existir (já usado pelo carrossel de banners).
