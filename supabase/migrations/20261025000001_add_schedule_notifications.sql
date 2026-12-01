-- ============================================================
-- MIGRATION: Agendamento - tabela de lembretes + RPC de sincronização
-- Data: 2026-10-25
--
-- Cria `schedule_notifications` (uma linha por admin x item do pedido
-- dentro da janela de lembrete) e a função idempotente que a materializa.
--
-- Janelas (calculadas em America/Sao_Paulo, igualzinho lib/agendamento.ts):
--   atrasado        data <  hoje
--   hoje            data =  hoje
--   proxima_semana  hoje < data <= hoje + 7
-- Fora da janela (> 7 dias) não existe linha.
--
-- Idempotente - pode ser rodada no SQL Editor do Supabase.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.schedule_notifications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_id        uuid NOT NULL,
  order_item_id   integer NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('atrasado', 'hoje', 'proxima_semana')),
  title           text NOT NULL,
  body            text NOT NULL,
  due_date        date NOT NULL,
  read_at         timestamptz,
  push_sent_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT schedule_notifications_item_unique UNIQUE (user_id, order_item_id)
);

CREATE INDEX IF NOT EXISTS idx_schedule_notifications_user_read
  ON public.schedule_notifications (user_id, read_at);

CREATE INDEX IF NOT EXISTS idx_schedule_notifications_user_due
  ON public.schedule_notifications (user_id, due_date);

-- RLS: só admin lê/escreve. As linhas são por usuário, então "lido"
-- é individual - um admin marcar como lido não esconde do outro.
ALTER TABLE public.schedule_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all" ON public.schedule_notifications;
CREATE POLICY "admin_all" ON public.schedule_notifications
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.schedule_notifications TO authenticated;

-- ============================================================
-- sync_schedule_notifications()
-- Varre os pedidos e materializa os lembretes. Pode ser chamada à vontade:
-- é idempotente (UNIQUE user_id + order_item_id) e serve tanto para o cron
-- quanto para a sincronização de segurança quando o painel abre.
-- ============================================================
CREATE OR REPLACE FUNCTION public.sync_schedule_notifications()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hoje date := (timezone('America/Sao_Paulo', now()))::date;
  v_criados integer := 0;
  v_atualizados integer := 0;
  v_removidos integer := 0;
  v_inserido boolean;
  r record;
  v_dias integer;
  v_kind text;
  v_titulo text;
  v_corpo text;
BEGIN
  -- Autorização: cron (service_role) ou admin logado. Nunca anon/cliente.
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  -- Fase 1: apaga tudo que não deve mais ter lembrete -
  -- item sem data, item finalizado, item fora da janela (> 7 dias),
  -- item sem pedido, ou usuário que não é mais admin.
  WITH alvo AS (
    SELECT u.id AS user_id, oi.id AS order_item_id
    FROM public.order_items oi
    JOIN public.user_private u ON true
    WHERE oi.order_id IS NOT NULL
      AND oi.scheduled_date IS NOT NULL
      -- COALESCE porque status é anulável: NULL NOT IN (...) = NULL = linha
      -- sumiria do lembrete em silêncio.
      AND COALESCE(oi.status, 'pendente') NOT IN ('pronto', 'entregue', 'concluido', 'cancelado')
      -- Pedido cancelado não lembra ninguém
      AND EXISTS (
        SELECT 1 FROM public.orders o
        WHERE o.id = oi.order_id
          AND COALESCE(o.status, 'pendente') <> 'cancelado'
      )
      AND ((timezone('America/Sao_Paulo', oi.scheduled_date))::date - v_hoje) <= 7
  )
  DELETE FROM public.schedule_notifications n
  WHERE NOT EXISTS (
    SELECT 1 FROM alvo a
    WHERE a.user_id = n.user_id
      AND a.order_item_id = n.order_item_id
  );
  GET DIAGNOSTICS v_removidos = ROW_COUNT;

  -- Fase 2: gera/atualiza os lembretes dentro da janela
  FOR r IN
    SELECT u.id AS user_id,
           oi.id AS order_item_id,
           oi.order_id,
           oi.item_name,
           (timezone('America/Sao_Paulo', oi.scheduled_date))::date AS venc
    FROM public.order_items oi
    JOIN public.user_private u ON true
    WHERE oi.order_id IS NOT NULL
      AND oi.scheduled_date IS NOT NULL
      AND COALESCE(oi.status, 'pendente') NOT IN ('pronto', 'entregue', 'concluido', 'cancelado')
      AND EXISTS (
        SELECT 1 FROM public.orders o
        WHERE o.id = oi.order_id
          AND COALESCE(o.status, 'pendente') <> 'cancelado'
      )
      AND ((timezone('America/Sao_Paulo', oi.scheduled_date))::date - v_hoje) <= 7
  LOOP
    v_dias := r.venc - v_hoje;

    IF v_dias < 0 THEN
      v_kind := 'atrasado';
      v_titulo := 'Agendamento atrasado';
      v_corpo := format('O agendamento de %s passou em %s.',
                        r.item_name, to_char(r.venc, 'DD/MM'));
    ELSIF v_dias = 0 THEN
      v_kind := 'hoje';
      v_titulo := 'Agendamento é hoje';
      v_corpo := format('O agendamento de %s é hoje (%s).',
                        r.item_name, to_char(r.venc, 'DD/MM'));
    ELSE
      -- v_dias está em 1..7 (o <= 7 já foi filtrado acima)
      v_kind := 'proxima_semana';
      v_titulo := 'Agendamento em breve';
      v_corpo := format('Faltam %s dias para o agendamento de %s (%s).',
                        v_dias, r.item_name, to_char(r.venc, 'DD/MM'));
    END IF;

    INSERT INTO public.schedule_notifications
      (user_id, order_id, order_item_id, kind, title, body, due_date)
    VALUES
      (r.user_id, r.order_id, r.order_item_id, v_kind, v_titulo, v_corpo, r.venc)
    ON CONFLICT (user_id, order_item_id) DO UPDATE
      SET kind        = EXCLUDED.kind,
          title       = EXCLUDED.title,
          body        = EXCLUDED.body,
          due_date    = EXCLUDED.due_date,
          updated_at  = now(),
          -- Escalou de tipo (7 dias -> hoje -> atrasado)? Volta a ficar
          -- não lido e rearma o push. Tipo igual, preserva os dois.
          read_at = CASE
            WHEN schedule_notifications.kind IS DISTINCT FROM EXCLUDED.kind THEN NULL
            ELSE schedule_notifications.read_at
          END,
          push_sent_at = CASE
            WHEN schedule_notifications.kind IS DISTINCT FROM EXCLUDED.kind THEN NULL
            ELSE schedule_notifications.push_sent_at
          END
    RETURNING (xmax = 0) INTO v_inserido;

    IF v_inserido THEN
      v_criados := v_criados + 1;
    ELSE
      v_atualizados := v_atualizados + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'criados', v_criados,
    'atualizados', v_atualizados,
    'removidos', v_removidos
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_schedule_notifications() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_schedule_notifications() TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.sync_schedule_notifications() FROM anon;
