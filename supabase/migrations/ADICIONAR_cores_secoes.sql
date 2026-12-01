-- Execute este SQL no Supabase SQL Editor para adicionar as cores das seções
ALTER TABLE public.site_settings
  ADD COLUMN IF NOT EXISTS icon_color text DEFAULT '#fafafa',
  ADD COLUMN IF NOT EXISTS services_color text DEFAULT '#E30613',
  ADD COLUMN IF NOT EXISTS inverter_color text DEFAULT '#8B5CF6';

UPDATE public.site_settings
  SET icon_color = COALESCE(icon_color, '#fafafa'),
      services_color = COALESCE(services_color, '#E30613'),
      inverter_color = COALESCE(inverter_color, '#8B5CF6')
  WHERE id = 1;
