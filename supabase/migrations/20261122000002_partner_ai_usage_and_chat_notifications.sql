/*
 * Quota de IA do parceiro + tipos de notificação de chat
 *
 * Guardrail G9: limite de plano é aplicado no servidor (nunca no front).
 */

-- ============================================================
-- TABELA DE CONSUMO DE IA
-- ============================================================
CREATE TABLE IF NOT EXISTS public.partner_ai_usage (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id   uuid NOT NULL REFERENCES public.partners(id) ON DELETE CASCADE,
  usage_date   date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo')::date,
  gemini_calls integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (partner_id, usage_date)
);

CREATE INDEX IF NOT EXISTS idx_partner_ai_usage_partner_date
  ON public.partner_ai_usage(partner_id, usage_date DESC);

ALTER TABLE public.partner_ai_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "partner_own_ai_usage" ON public.partner_ai_usage;
CREATE POLICY "partner_own_ai_usage" ON public.partner_ai_usage
  FOR SELECT
  USING (
    partner_id IN (SELECT id FROM public.partners WHERE user_id = auth.uid())
  );

DROP POLICY IF EXISTS "admin_all_ai_usage" ON public.partner_ai_usage;
CREATE POLICY "admin_all_ai_usage" ON public.partner_ai_usage
  FOR ALL
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================
-- CONSUMIR COTA (p_limit = -1 significa ilimitado)
-- ============================================================
CREATE OR REPLACE FUNCTION public.consume_partner_ai_quota(
  p_limit integer DEFAULT 5
)
RETURNS TABLE (
  allowed     boolean,
  used        integer,
  limit_value integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id uuid;
  v_used       integer;
  v_today      date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT id INTO v_partner_id
    FROM public.partners
   WHERE user_id = auth.uid()
     AND active = true
   LIMIT 1;

  IF v_partner_id IS NULL THEN
    RETURN QUERY SELECT false, 0, p_limit;
    RETURN;
  END IF;

  INSERT INTO public.partner_ai_usage (partner_id, usage_date, gemini_calls)
  VALUES (v_partner_id, v_today, 0)
  ON CONFLICT (partner_id, usage_date) DO NOTHING;

  SELECT gemini_calls INTO v_used
    FROM public.partner_ai_usage
   WHERE partner_id = v_partner_id
     AND usage_date = v_today
   FOR UPDATE;

  IF p_limit >= 0 AND v_used >= p_limit THEN
    RETURN QUERY SELECT false, v_used, p_limit;
    RETURN;
  END IF;

  UPDATE public.partner_ai_usage
     SET gemini_calls = gemini_calls + 1,
         updated_at = now()
   WHERE partner_id = v_partner_id
     AND usage_date = v_today;

  RETURN QUERY SELECT true, v_used + 1, p_limit;
END;
$$;

-- ============================================================
-- CONSULTAR USO (sem consumir)
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_partner_ai_usage(
  p_limit integer DEFAULT 5
)
RETURNS TABLE (
  used        integer,
  limit_value integer,
  remaining   integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id uuid;
  v_used       integer := 0;
  v_today      date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT id INTO v_partner_id
    FROM public.partners
   WHERE user_id = auth.uid()
     AND active = true
   LIMIT 1;

  IF v_partner_id IS NULL THEN
    RETURN QUERY SELECT 0, p_limit, 0;
    RETURN;
  END IF;

  SELECT COALESCE(gemini_calls, 0) INTO v_used
    FROM public.partner_ai_usage
   WHERE partner_id = v_partner_id
     AND usage_date = v_today;

  RETURN QUERY
  SELECT
    v_used,
    p_limit,
    CASE WHEN p_limit < 0 THEN -1 ELSE GREATEST(p_limit - v_used, 0) END;
END;
$$;

GRANT EXECUTE ON FUNCTION public.consume_partner_ai_quota(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_partner_ai_usage(integer) TO authenticated;

-- ============================================================
-- TIPOS DE NOTIFICAÇÃO DE CHAT
-- (Task 2 do plano expande a lista completa — aqui só o necessário ao chat)
-- ============================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'partner_notifications_type_check'
       AND conrelid = 'public.partner_notifications'::regclass
  ) THEN
    ALTER TABLE public.partner_notifications
      DROP CONSTRAINT partner_notifications_type_check;

    ALTER TABLE public.partner_notifications
      ADD CONSTRAINT partner_notifications_type_check
      CHECK (type IN (
        'service_offer', 'offer_accepted', 'offer_expired', 'service_update',
        'payment_registered', 'rating_received',
        'chat_admin_waiting', 'chat_admin_joined', 'chat_admin_closed'
      ));
  END IF;
END;
$$;
