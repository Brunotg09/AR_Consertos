-- Execute este SQL no Supabase SQL Editor para adicionar a coluna icon_color
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS icon_color text DEFAULT '#E30613';

-- Se a linha já existir, garantir valor
UPDATE public.site_settings
  SET icon_color = COALESCE(icon_color, '#E30613')
  WHERE id = 1;
