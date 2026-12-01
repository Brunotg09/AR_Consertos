-- ============================================================
-- MIGRATION: Autosave do progresso do serviço (fotos, assinatura, relatório)
-- Data: 2026-11-28
--
-- PROBLEMA QUE ESTA MIGRATION CORRIGE:
--   O parceiro só conseguia gravar as fotos, a assinatura e o relatório
--   técnico na OS quando clicava em "Concluir Serviço" (RPC
--   complete_partner_service). Se saísse da página antes, o trabalho era
--   perdido (as fotos ficavam órfãs no Storage).
--
-- O QUE ESTA MIGRATION FAZ:
--   1) cria public.save_service_progress(...) — grava o progresso parcial
--      do serviço SEM mudar o status da OS;
--   2) valida a autorização DENTRO da função (SECURITY DEFINER):
--        - admin: sempre;
--        - dono da OS (accepted_by / partner_id);
--        - membro da equipe (service_team_members);
--   3) parceiro/membro só grava com a OS em 'in_progress' (serviço
--      concluído fica congelado — só o admin altera).
--
-- SEMÂNTICA DOS PARÂMETROS:
--   NULL  -> mantém o valor atual do campo
--   '{}'  -> substitui o array por um array vazio (apaga tudo)
--   ''    -> limpa o campo (assinatura / relatório)
--
-- A migration é aplicada pelo usuário no SQL Editor.
-- ============================================================

CREATE OR REPLACE FUNCTION public.save_service_progress(
  p_service_order_id uuid,
  p_before_photos text[] DEFAULT NULL,
  p_after_photos text[] DEFAULT NULL,
  p_signature_url text DEFAULT NULL,
  p_technical_report text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_partner uuid;
  v_is_admin boolean := false;
  v_status text;
  v_permitted boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Não autenticado';
  END IF;

  v_is_admin := public.is_admin();

  SELECT p.id INTO v_partner
  FROM public.partners p
  WHERE p.user_id = v_uid
  LIMIT 1;

  SELECT so.status INTO v_status
  FROM public.service_orders so
  WHERE so.id = p_service_order_id;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  -- Admin pode sempre (inclusive em OS concluída/cancelada)
  IF NOT v_is_admin THEN
    IF v_partner IS NULL THEN
      RAISE EXCEPTION 'Parceiro não encontrado';
    END IF;

    -- Dono da OS ou membro da equipe
    SELECT EXISTS (
      SELECT 1
      FROM public.service_orders so
      WHERE so.id = p_service_order_id
        AND (so.accepted_by = v_partner OR so.partner_id = v_partner)
    ) OR EXISTS (
      SELECT 1
      FROM public.service_team_members stm
      WHERE stm.service_order_id = p_service_order_id
        AND stm.partner_id = v_partner
    ) INTO v_permitted;

    IF NOT v_permitted THEN
      RAISE EXCEPTION 'Sem permissão para alterar esta OS';
    END IF;

    -- Serviço congelado fora do andamento
    IF v_status <> 'in_progress' THEN
      RAISE EXCEPTION 'Serviço não está em andamento';
    END IF;
  END IF;

  UPDATE public.service_orders SET
    before_photos = CASE WHEN p_before_photos IS NULL THEN before_photos ELSE p_before_photos END,
    after_photos = CASE WHEN p_after_photos IS NULL THEN after_photos ELSE p_after_photos END,
    signature_url = CASE WHEN p_signature_url IS NULL THEN signature_url ELSE p_signature_url END,
    technical_report = CASE WHEN p_technical_report IS NULL THEN technical_report ELSE p_technical_report END,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN FOUND;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_service_progress(uuid, text[], text[], text, text) TO authenticated, service_role;
