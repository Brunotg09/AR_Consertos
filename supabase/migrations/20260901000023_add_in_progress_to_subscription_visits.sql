-- Adicionar status 'in_progress' ao CHECK constraint de subscription_visits
ALTER TABLE subscription_visits DROP CONSTRAINT IF EXISTS subscription_visits_status_check;
ALTER TABLE subscription_visits ADD CONSTRAINT subscription_visits_status_check CHECK (status IN ('pending', 'in_progress', 'completed', 'missed', 'cancelled'));
