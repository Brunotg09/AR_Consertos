-- Adicionar visit_interval para definir a frequência das visitas na assinatura
-- Valores: '7d' (7 dias), '15d' (15 dias), '1m' (1 mês), '2m' (2 meses), '3m' (3 meses), '6m' (6 meses)
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS visit_interval text DEFAULT '1m'
  CHECK (visit_interval IN ('7d', '15d', '1m', '2m', '3m', '6m'));
