-- ============================================================
-- MIGRATION: Eventos locais do sistema (central do proprietário)
-- Data: 2026-12-03
--
-- Guarda apenas o estado operacional (aberto/resolvido) dos eventos
-- capturados no servidor. Não é cópia do Sentry/Grafana: retenção
-- segue os limites gratuitos desses serviços.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.system_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source      text NOT NULL CHECK (source IN ('api','webhook','cron','payment','push','ui')),
  severity    text NOT NULL CHECK (severity IN ('info','warning','error','critical')),
  message     text NOT NULL,
  route       text,
  external_id text,
  context     jsonb,
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid
);

CREATE INDEX IF NOT EXISTS idx_system_events_status_created
  ON public.system_events (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_events_severity_created
  ON public.system_events (severity, created_at DESC);

ALTER TABLE public.system_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS owner_select_system_events ON public.system_events;
CREATE POLICY owner_select_system_events ON public.system_events
  FOR SELECT TO authenticated USING (public.is_owner());

DROP POLICY IF EXISTS owner_update_system_events ON public.system_events;
CREATE POLICY owner_update_system_events ON public.system_events
  FOR UPDATE TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());

-- service_role usa service_role policy (bypass RLS), mas deixamos explícito
-- para leituras de auditoria no SQL Editor.
GRANT SELECT, UPDATE ON public.system_events TO authenticated;
