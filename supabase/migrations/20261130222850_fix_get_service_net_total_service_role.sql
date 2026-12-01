-- ------------------------------------------------------------
-- fix: get_service_net_total rejeitava chamadas de service_role
--
-- Sintoma observado (dev, 2026-11-30):
--   GET /api/partner/service-team?service_order_id=... -> 500
--   [service-team] P0001: 'Não autorizado a ler o valor deste serviço'
--   (toast "Não foi possível carregar a equipe" em toda visita à OS)
--
-- Causa: a guarda lia APENAS o setting individual
-- `request.jwt.claim.role`, que o PostgREST deste projeto não expõe.
-- Sob service_role o valor era '' e a função tratava o servidor como
-- um cliente qualquer (auth.uid() nulo) e rejeitava a leitura.
--
-- Correção: usa `auth.role()` — mesmo padrão das guardas irmãs desta
-- migration (`apply_so_payment`, `register_so_payment`) e de
-- `credit_order_item_payment` — que resolve o papel tanto do setting
-- individual quanto do JSON `request.jwt.claims`, com fallback para
-- `current_user`. Verificado no banco: `auth.role()` existe e devolve
-- 'service_role' sob a chave de servidor.
--
-- Idempotente: CREATE OR REPLACE com a MESMA assinatura. Não altera
-- retorno, nem grants, nem o comportamento para clientes anônimos /
-- autenticados (a guarda de dono/aceitador/membro continua valendo).
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_service_net_total(p_so_id uuid)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_total numeric;
  v_comm numeric;
BEGIN
  SELECT COALESCE(so.total, so.amount_paid, 0),
         COALESCE(so.commission_percentage, 0)
    INTO v_total, v_comm
  FROM public.service_orders so
  WHERE so.id = p_so_id;

  IF v_total IS NULL THEN RETURN 0; END IF;

  -- service_role (chave de servidor) e admin passam direto; os demais
  -- precisam ser dono/aceitador da OS ou membro da equipe.
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.service_orders so
      WHERE so.id = p_so_id
        AND (
          so.partner_id IN (SELECT p.id FROM public.partners p WHERE p.user_id = auth.uid())
          OR so.accepted_by IN (SELECT p.id FROM public.partners p WHERE p.user_id = auth.uid())
          -- Membro da equipe também enxerga o líquido (a UI exibe para todos).
          OR EXISTS (
            SELECT 1 FROM public.service_team_members stm
            WHERE stm.service_order_id = so.id
              AND stm.partner_id IN (SELECT p2.id FROM public.partners p2 WHERE p2.user_id = auth.uid())
          )
        )
    ) THEN
      RAISE EXCEPTION 'Não autorizado a ler o valor deste serviço';
    END IF;
  END IF;

  RETURN round(v_total * (1 - (v_comm / 100.0)), 2);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_service_net_total(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_service_net_total(uuid) TO authenticated, service_role;
