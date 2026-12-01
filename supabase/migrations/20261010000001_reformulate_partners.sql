-- ============================================================
-- MIGRATION: Reformular partners de empresa (CNPJ) para
--             profissional autônomo (CPF)
-- Data: 2026-10-10
-- ============================================================

-- 1. Renomear colunas e ajustar obrigatoriedade
ALTER TABLE public.partners
  RENAME COLUMN name TO full_name;

-- Remover CNPJ (modelo antigo B2B). Em produção, fazer backup antes.
ALTER TABLE public.partners
  DROP COLUMN IF EXISTS cnpj;

ALTER TABLE public.partners
  ALTER COLUMN email SET NOT NULL;

ALTER TABLE public.partners
  ALTER COLUMN phone SET NOT NULL;

-- commission_percentage deixa de ser global por parceiro
-- (passa a ser por oferta em service_orders.commission_percentage)
ALTER TABLE public.partners
  DROP COLUMN IF EXISTS commission_percentage;

-- 2. Novas colunas do modelo PF
ALTER TABLE public.partners
  ADD COLUMN IF NOT EXISTS user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS cpf varchar(14) UNIQUE,
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS categories text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS bio text,
  ADD COLUMN IF NOT EXISTS experience_years integer,
  ADD COLUMN IF NOT EXISTS address_street text,
  ADD COLUMN IF NOT EXISTS address_number text,
  ADD COLUMN IF NOT EXISTS address_neighborhood text,
  ADD COLUMN IF NOT EXISTS address_city text,
  ADD COLUMN IF NOT EXISTS address_state varchar(2),
  ADD COLUMN IF NOT EXISTS address_zipcode varchar(9),
  ADD COLUMN IF NOT EXISTS average_rating numeric(3,2)
    CHECK (average_rating >= 0 AND average_rating <= 5),
  ADD COLUMN IF NOT EXISTS total_ratings integer NOT NULL DEFAULT 0
    CHECK (total_ratings >= 0),
  ADD COLUMN IF NOT EXISTS mp_account_id text,
  ADD COLUMN IF NOT EXISTS mp_connected_at timestamptz;

ALTER TABLE public.partners
  ALTER COLUMN total_ratings SET DEFAULT 0;

-- 3. Limpar/ajustar dados legados (em dev pode ser vazio)
UPDATE public.partners
SET email = COALESCE(email, 'parceiro-' || id || '@placeholder.local')
WHERE email IS NULL OR email = '';

UPDATE public.partners
SET phone = COALESCE(NULLIF(phone, ''), '(00) 00000-0000')
WHERE phone IS NULL OR phone = '';

-- CPF placeholder para registros legados (ser editado pelo admin)
UPDATE public.partners
SET cpf = '000.000.000-00'
WHERE cpf IS NULL;

-- Se restou alguma linha sem foto, marcar ativa mas com foto vazia
-- (ficha será editada pelo admin; foto só obrigatória em novos cadastros no front)
UPDATE public.partners
SET photo_url = COALESCE(photo_url, '')
WHERE photo_url IS NULL;

ALTER TABLE public.partners
  ALTER COLUMN cpf SET NOT NULL,
  ALTER COLUMN photo_url SET NOT NULL;

-- 4. Índices
CREATE INDEX IF NOT EXISTS idx_partners_user_id ON public.partners(user_id);
CREATE INDEX IF NOT EXISTS idx_partners_cpf ON public.partners(cpf);
CREATE INDEX IF NOT EXISTS idx_partners_email ON public.partners(email);
CREATE INDEX IF NOT EXISTS idx_partners_categories ON public.partners USING gin (categories);
CREATE INDEX IF NOT EXISTS idx_partners_is_active ON public.partners(active);

-- 5. Constraint de categorias válidas
ALTER TABLE public.partners DROP CONSTRAINT IF EXISTS partners_categories_valid;
ALTER TABLE public.partners ADD CONSTRAINT partners_categories_valid
  CHECK (categories <@ ARRAY[
    'Ar Condicionado', 'Geladeira', 'Máquina de Lavar', 'TV/Monitor', 'Outros'
  ]::text[]);
