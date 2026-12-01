-- ============================================================
-- Split de comissão via OAuth do parceiro
--
-- O split (application_fee) exige o access_token do VENDEDOR.
-- O /api/mercadopago/callback já troca o code por token, mas
-- descartava o access_token — aqui passamos a salvá-lo.
--
-- Os tokens ficam numa tabela SEPARADA e fechada (não expõe a
-- tabela partners que o site lê publicamente).
--
-- ⚠️ APlicar com confirmação: npx supabase db push ou SQL Editor.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.partner_mp_tokens (
  partner_id uuid PRIMARY KEY REFERENCES public.partners(id) ON DELETE CASCADE,
  access_token text NOT NULL,
  refresh_token text,
  expires_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

COMMENT ON TABLE public.partner_mp_tokens IS
  'Tokens OAuth do Mercado Pago por parceiro (usados como Bearer em pagamentos com split/application_fee). Segredos — leitura/escrita apenas via service_role (rotas server-side).';

-- RLS fechado: ninguém acessa via API pública (anon/authenticated sem policies).
-- Rotas server-side usam service_role (bypassa RLS).
ALTER TABLE public.partner_mp_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "no_client_access" ON public.partner_mp_tokens;
CREATE POLICY "no_client_access" ON public.partner_mp_tokens
  FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

-- Sem grants para anon/authenticated (só service_role consegue ler)
REVOKE ALL ON public.partner_mp_tokens FROM anon, authenticated;
