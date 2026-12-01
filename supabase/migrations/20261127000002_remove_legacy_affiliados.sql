-- ============================================================
-- MIGRATION: Remove sistema legado de afiliados (contract)
-- Data: 2026-11-27
-- Parte 2/2 — rodar SÓ DEPOIS de:
--   1) 20261127000001_service_team_and_offer_v2.sql
--   2) deploy do código sem has_afiliacao/afiliado_partner_ids
--      (Task 2: src/lib/security.ts, src/lib/partner-api-helpers.ts,
--       app/api/partner/fichas, app/api/partner/service-orders,
--       app/parceiro/servicos/novo)
-- Enquanto isso as colunas ficam com DEFAULT e ninguém escreve nelas.
-- ============================================================

DROP TRIGGER IF EXISTS trg_validate_afiliados_limit ON public.partner_fichas;
DROP TRIGGER IF EXISTS validate_afiliados_limit ON public.partner_fichas;
DROP FUNCTION IF EXISTS public.validate_afiliados_limit();

ALTER TABLE public.partner_fichas DROP COLUMN IF EXISTS afiliado_partner_ids;
ALTER TABLE public.partner_fichas DROP COLUMN IF EXISTS has_afiliacao;

-- ============================================================
-- FIM (parte 2/2)
-- ============================================================
