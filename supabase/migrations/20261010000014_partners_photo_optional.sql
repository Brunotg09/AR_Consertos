-- ============================================================
-- MIGRATION: photo_url opcional em partners
-- Permite cadastrar parceiro sem foto (foto vem do perfil depois)
-- Data: 2026-10-10
-- ============================================================

ALTER TABLE public.partners ALTER COLUMN photo_url DROP NOT NULL;

UPDATE public.partners
SET photo_url = NULL
WHERE photo_url = '';
