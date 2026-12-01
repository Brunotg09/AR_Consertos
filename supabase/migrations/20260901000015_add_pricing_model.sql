-- Substituir pricing_model (text) por pricing_config (jsonb) com dados completos de assinatura
-- Remove a coluna antiga se existir, e cria a nova

ALTER TABLE services DROP COLUMN IF EXISTS pricing_model;
ALTER TABLE partner_services DROP COLUMN IF EXISTS pricing_model;

ALTER TABLE services ADD COLUMN IF NOT EXISTS pricing_config jsonb DEFAULT NULL;
ALTER TABLE partner_services ADD COLUMN IF NOT EXISTS pricing_config jsonb DEFAULT NULL;

-- Exemplo de pricing_config:
-- {
--   "model": "ambos",
--   "price": 150.00,
--   "intervals": [
--     { "value": "7d", "label": "A cada 7 dias", "days": 7 },
--     { "value": "15d", "label": "A cada 15 dias", "days": 15 },
--     { "value": "1m", "label": "A cada 1 mês", "days": 30 },
--     { "value": "2m", "label": "A cada 2 meses", "days": 60 }
--   ]
-- }

-- Preencher dados para serviços de Climatização (ambos com intervalos)
UPDATE services SET pricing_config = '{
  "model": "ambos",
  "intervals": [
    {"value": "7d", "label": "A cada 7 dias", "days": 7},
    {"value": "15d", "label": "A cada 15 dias", "days": 15},
    {"value": "1m", "label": "A cada 1 mês", "days": 30},
    {"value": "2m", "label": "A cada 2 meses", "days": 60},
    {"value": "3m", "label": "A cada 3 meses", "days": 90}
  ]
}' WHERE category = 'Climatização';

UPDATE services SET pricing_config = '{
  "model": "ambos",
  "intervals": [
    {"value": "1m", "label": "A cada 1 mês", "days": 30},
    {"value": "2m", "label": "A cada 2 meses", "days": 60},
    {"value": "3m", "label": "A cada 3 meses", "days": 90},
    {"value": "6m", "label": "A cada 6 meses", "days": 180}
  ]
}' WHERE name ILIKE '%higienização%';

-- Todos os outros serviços ficam com model avulso (NULL ou avulso)
UPDATE services SET pricing_config = '{"model": "avulso"}' WHERE pricing_config IS NULL;
