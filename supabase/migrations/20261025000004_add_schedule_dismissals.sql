-- ============================================================
-- MIGRATION: Remover notificações do sino (dismiss)
-- Data: 2026-10-25
--
-- Resolve: "queria poder deletar as notificações pra não ficar muita coisa".
--
-- Por que uma tabela nova em vez de apagar a linha de
-- `schedule_notifications`: essa tabela é MATERIALIZADA. A sync (cron diário
-- ou ao abrir o painel) recria tudo o que estiver elegível, então apagar a
-- linha faria a notificação voltar no sync seguinte. A remoção precisa ficar
-- registrada FORA da tabela materializada.
--
-- Por que a chave é (user, item, kind): o descarte vale para AQUELE tipo de
-- lembrete. Se a data mudar ou o lembrete escalar (em breve -> hoje ->
-- atrasado), o `kind` muda, a linha descartada não casa mais e o lembrete
-- volta a aparecer — junto com push novo, porque a sync já zera
-- `push_sent_at`/`read_at` quando o `kind` muda.
--
-- Idempotente - pode ser rodada no SQL Editor do Supabase.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.schedule_dismissals (
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  order_item_id  integer NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('atrasado', 'hoje', 'proxima_semana')),
  dismissed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, order_item_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_schedule_dismissals_user
  ON public.schedule_dismissals (user_id);

ALTER TABLE public.schedule_dismissals ENABLE ROW LEVEL SECURITY;

-- Cada admin só enxerga (e só escreve) o descarte dele.
DROP POLICY IF EXISTS "admin_all" ON public.schedule_dismissals;
CREATE POLICY "admin_all" ON public.schedule_dismissals
  FOR ALL TO authenticated
  USING (public.is_admin() AND user_id = (select auth.uid()))
  WITH CHECK (public.is_admin() AND user_id = (select auth.uid()));

GRANT SELECT, INSERT ON public.schedule_dismissals TO authenticated;

-- Se o item do pedido sumir, o descarte some junto (defensivo: a chave é só
-- um inteiro, e um erro aqui nunca pode impedir a migration de rodar).
DO $$
BEGIN
  ALTER TABLE public.schedule_dismissals
    ADD CONSTRAINT fk_schedule_dismissals_item
    FOREIGN KEY (order_item_id)
    REFERENCES public.order_items (id)
    ON DELETE CASCADE;
EXCEPTION
  WHEN others THEN
    RAISE NOTICE 'FK para order_items nao adicionada (%). Sem cascata, nao atrapalha.', SQLERRM;
END $$;

-- ============================================================
-- Conferir depois:
--   SELECT * FROM schedule_dismissals;
--   -- (no app: botão X no card da notificação, ou "Limpar tudo")
-- ============================================================
