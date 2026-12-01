-- ============================================================
-- MIGRATION: Homologação segura — correções bloqueadoras
-- Criada por: supabase migration new homologacao_segura (CLI)
-- Data: 2026-11-30
--
-- Escopo desta seção (Tarefa 2 — proteção de dados):
--   1. Remove a leitura pública irrestrita de public.partners
--   2. Cria uma projeção pública com colunas explicitamente seguras
--   3. Exige autorização em get_service_net_total
--   4. Exige autorização em get_partner_performance
--   5. Faz get_service_order_by_rating_token retornar só colunas exibidas
--   6. Fecha a auto-avaliação em submit_service_rating
--   7. Torna submit_service_rating_public atômico contra envio concorrente
--
-- NÃO altera dados existentes. NÃO é para aplicar sem backup.
-- ============================================================

-- ============================================================
-- SEÇÃO 0 — PRÉ-CONDIÇÃO DE DADOS (executa antes de tudo)
--
-- Se houver `mp_payment_id` duplicado em payment_history, o índice
-- único criado na Tarefa 4 não poderia ser construído — e, pior, a
-- idempotência de pagamento já estaria comprometida.
--
-- Comportamento: ABORTA a migration listando quantos grupos estão
-- duplicados. Nenhum dado é reparado automaticamente.
-- Reconciliação manual: revisar os registros antes de reaplicar.
-- ============================================================
DO $$
DECLARE
  v_grupos integer;
BEGIN
  SELECT COUNT(*) INTO v_grupos
  FROM (
    SELECT mp_payment_id
    FROM public.payment_history
    WHERE mp_payment_id IS NOT NULL
    GROUP BY mp_payment_id
    HAVING COUNT(*) > 1
  ) AS duplicados;

  IF v_grupos > 0 THEN
    RAISE EXCEPTION 'HOMOLOGACAO ABORTADA: % mp_payment_id(s) duplicado(s) em public.payment_history. Reconcilie os registros antes de aplicar esta migration. Nenhuma alteração foi feita.', v_grupos;
  END IF;
END $$;

-- ------------------------------------------------------------
-- 1. Parceiros: remover leitura pública irrestrita
--    A policy `public_read_active_partners` não tinha cláusula TO,
--    valia para anon E authenticated, e RLS restringe LINHA, não
--    COLUNA: qualquer chamador anônimo lia CPF, endereço, e-mail,
--    telefone, mp_account_id e notas de todos os parceiros ativos.
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "public_read_active_partners" ON public.partners;
DROP POLICY IF EXISTS "public_select_active_partners" ON public.partners;

-- Anônimo não tem mais nenhum direito de leitura sobre a tabela bruta.
-- (Nenhuma página pública consulta public.partners diretamente;
--  o catálogo usa a projeção criada no item 2.)
REVOKE SELECT ON public.partners FROM anon;

-- ------------------------------------------------------------
-- 2. Projeção segura de parceiros ativos
--    security_invoker = false é DELIBERADO: a view é dona de si e
--    aplica a própria lista de colunas + filtro active. É isto que
--    substitui a leitura direta, porque RLS não reduz colunas.
--    Nada de CPF, endereço, e-mail, telefone, user_id, notes ou
--    mp_account_id: expõe-se apenas se o parceiro está no Mercado
--    Pago (mp_connected boolean), que é o único uso real no app.
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW public.active_partners_directory
WITH (security_invoker = false, security_barrier = true) AS
SELECT
  p.id,
  p.full_name,
  p.categories,
  (p.mp_account_id IS NOT NULL) AS mp_connected
FROM public.partners p
WHERE p.active = true;

COMMENT ON VIEW public.active_partners_directory IS
  'Diretório de parceiros ativos com colunas explicitamente seguras. Substitui a leitura direta da tabela partners por clientes autenticados.';

REVOKE ALL ON public.active_partners_directory FROM PUBLIC, anon;
GRANT SELECT ON public.active_partners_directory TO authenticated;

-- ------------------------------------------------------------
-- 3. get_service_net_total — exige autorização
--    Qualquer autenticado podia consultar o líquido e a comissão de
--    QUALQUER OS conhecendo o UUID (cross-tenant).
--    Decisão: mantém GRANT para authenticated, mas a guarda interna
--    exige admin, service_role (chamada de servidor) ou o parceiro
--    dono/aceitador da OS.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_service_net_total(p_so_id uuid)
RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_total numeric;
  v_comm numeric;
  v_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  SELECT COALESCE(so.total, so.amount_paid, 0),
         COALESCE(so.commission_percentage, 0)
    INTO v_total, v_comm
  FROM public.service_orders so
  WHERE so.id = p_so_id;

  IF v_total IS NULL THEN RETURN 0; END IF;

  -- service_role é chave de servidor: já detém acesso total ao banco.
  IF v_role <> 'service_role' AND NOT public.is_admin() THEN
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

-- ------------------------------------------------------------
-- 4. get_partner_performance — exige admin ou o próprio parceiro
--    Qualquer autenticado podia agregar volume, itens em aberto,
--    atrasos e desempenho de qualquer parceiro.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_partner_performance(p_partner_id uuid)
RETURNS TABLE (
  total_services bigint,
  average_rating numeric,
  avg_duration_hours numeric,
  open_count bigint,
  overdue_count bigint,
  completed_this_month bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.partners p
      WHERE p.id = p_partner_id AND p.user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Não autorizado a ler métricas deste parceiro';
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id AND so.status = 'completed')::bigint,
    COALESCE((SELECT p2.average_rating FROM public.partners p2 WHERE p2.id = p_partner_id), 0),
    COALESCE((
      SELECT ROUND(AVG(EXTRACT(EPOCH FROM (so.completed_at - so.started_at)) / 3600.0)::numeric, 1)
      FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
        AND so.status = 'completed'
        AND so.started_at IS NOT NULL AND so.completed_at IS NOT NULL
        AND so.completed_at >= so.started_at
    ), 0),
    (SELECT COUNT(*) FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
        AND so.status IN ('accepted', 'in_progress'))::bigint,
    (SELECT COUNT(*) FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
        AND so.status IN ('accepted', 'in_progress')
        AND COALESCE(so.accepted_at, so.created_at) < now() - interval '7 days')::bigint,
    (SELECT COUNT(*) FROM public.service_orders so
      WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
        AND so.status = 'completed'
        AND so.completed_at >= date_trunc('month', now()))::bigint;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_partner_performance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_partner_performance(uuid) TO authenticated;

-- ------------------------------------------------------------
-- 5. get_service_order_by_rating_token — só colunas exibidas
--    Era SELECT *: devolvia CPF, telefone, endereço, geolocalização,
--    assinatura, observações técnicas e comissões a quem tivesse o
--    token. A página de avaliação usa apenas as 9 colunas abaixo.
--    RETORNO MUDA (SETOF -> TABLE), então DROP primeiro:
--    CREATE OR REPLACE não altera tipo de retorno de função existente.
-- ------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_service_order_by_rating_token(uuid);

CREATE FUNCTION public.get_service_order_by_rating_token(
  p_rating_token uuid
) RETURNS TABLE (
  id uuid,
  client_name text,
  category text,
  total numeric,
  completed_at timestamptz,
  status text,
  rating integer,
  review text,
  rated_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  RETURN QUERY
  SELECT
    so.id,
    so.client_name,
    so.category,
    so.total,
    so.completed_at,
    so.status,
    so.rating,
    so.review,
    so.rated_at
  FROM public.service_orders so
  WHERE so.rating_token = p_rating_token;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_service_order_by_rating_token(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_service_order_by_rating_token(uuid) TO anon, authenticated;

COMMENT ON FUNCTION public.get_service_order_by_rating_token(uuid) IS
  'Leitura pública mínima da OS para a página de avaliação. Não retorna PII nem valores internos do parceiro.';

-- ------------------------------------------------------------
-- 6. submit_service_rating — fecha a auto-avaliação sem pedido
--    A checagem de dono só rodava quando order_id IS NOT NULL.
--    Para OS sem pedido (criada pelo parceiro) qualquer usuário
--    autenticado que conhecesse o UUID podia avaliar.
--    Sem order_id, o vínculo passa a ser provado pela cadeia
--    order_items -> orders do próprio chamador.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_service_rating(
  p_service_order_id uuid,
  p_rating integer,
  p_review text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_partner_id uuid;
BEGIN
  IF p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Nota deve ser entre 1 e 5';
  END IF;

  SELECT * INTO v_so FROM public.service_orders so WHERE so.id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'Serviço não encontrado';
  END IF;

  IF v_so.status <> 'completed' THEN
    RAISE EXCEPTION 'Apenas serviços concluídos podem ser avaliados';
  END IF;

  IF v_so.rated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Serviço já avaliado';
  END IF;

  -- Dono do pedido vinculado
  IF v_so.order_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = v_so.order_id AND o.user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Você não pode avaliar este serviço';
    END IF;
  ELSE
    -- Sem pedido vinculado: exige que o chamador seja dono de um
    -- pedido que possua item apontando para esta OS.
    IF NOT EXISTS (
      SELECT 1
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.service_order_id = v_so.id
        AND o.user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Você não pode avaliar este serviço';
    END IF;
  END IF;

  -- Impedir auto-avaliação pelo parceiro
  v_partner_id := COALESCE(v_so.accepted_by, v_so.partner_id);
  IF EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.id = v_partner_id
      AND p.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'O parceiro que realizou o serviço não pode avaliá-lo';
  END IF;

  UPDATE public.service_orders
  SET rating = p_rating,
      review = NULLIF(trim(p_review), ''),
      rated_at = now(),
      updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_service_rating(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_service_rating(uuid, integer, text) TO authenticated;

-- ------------------------------------------------------------
-- 7. submit_service_rating_public — gravação atômica
--    O SELECT seguido de UPDATE permitia que dois envios
--    concorrentes passassem ambos pela checagem de rated_at.
--    A condição passa a estar no próprio UPDATE.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_service_rating_public(
  p_rating_token uuid,
  p_rating integer,
  p_review text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
BEGIN
  IF p_rating < 1 OR p_rating > 5 THEN
    RAISE EXCEPTION 'Nota deve ser entre 1 e 5';
  END IF;

  SELECT * INTO v_so FROM public.service_orders so WHERE so.rating_token = p_rating_token;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'Link de avaliação inválido ou expirado';
  END IF;

  IF v_so.status <> 'completed' THEN
    RAISE EXCEPTION 'Apenas serviços concluídos podem ser avaliados';
  END IF;

  -- Impedir que o próprio parceiro avalie o próprio serviço
  IF EXISTS (
    SELECT 1 FROM public.partners p
    WHERE p.id = COALESCE(v_so.accepted_by, v_so.partner_id)
      AND p.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'O parceiro que realizou o serviço não pode avaliá-lo';
  END IF;

  -- UPDATE condicional: se outro envio já gravou, FOUND fica false.
  UPDATE public.service_orders
  SET rating = p_rating,
      review = NULLIF(trim(p_review), ''),
      rated_at = now(),
      updated_at = now()
  WHERE id = v_so.id
    AND rated_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Este serviço já foi avaliado';
  END IF;

  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.submit_service_rating_public(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_service_rating_public(uuid, integer, text) TO anon, authenticated;

-- ============================================================
-- FIM DA SEÇÃO DA TAREFA 2
-- ============================================================


-- ============================================================
-- TAREFA 3 — 2FA efetivo, autoatribuição de parceiro e
--            consistência de autorização
-- ============================================================

-- ------------------------------------------------------------
-- 3.1 Trigger de colunas de segurança do perfil
--
-- A trigger anterior só protegia as colunas 2FA e usava
-- `COALESCE(auth.role(), current_user)`. Como `auth.role()` devolve o
-- claim do JWT ('authenticated') mesmo dentro de uma função
-- SECURITY DEFINER, as RPCs próprias também eram bloqueadas — por isso
-- login/logout/minha-conta não conseguiam limpar ou alternar o 2FA.
--
-- A nova trigger distingue o PAPEL DE EXECUÇÃO:
--   * UPDATE direto do cliente  -> current_user = 'authenticated'  (bloqueia)
--   * RPC SECURITY DEFINER      -> current_user = 'postgres'       (permite)
--   * service_role / postgres   -> permite
-- E passa a proteger também `partner_id` (ver 3.3).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_direct_security_profile_change()
RETURNS trigger
-- SECURITY INVOKER é OBRIGATÓRIO aqui: a decisão depende de `current_user`.
-- Com DEFINER, current_user seria sempre o dono (postgres) e a guarda
-- nunca dispararia. Invoker preserva 'authenticated' na escrita direta e
-- herda 'postgres' quando a escrita vem de uma RPC definer.
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF (NEW.two_fa_verified_at IS DISTINCT FROM OLD.two_fa_verified_at
      OR NEW.email_2fa_enabled  IS DISTINCT FROM OLD.email_2fa_enabled
      OR NEW.partner_id         IS DISTINCT FROM OLD.partner_id)
     AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin')
     AND COALESCE(auth.role(), '') <> 'service_role'
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Colunas de segurança do perfil (2FA, partner_id) só podem ser alteradas pelo serviço';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_direct_2fa_profile_change   ON public.profiles;
DROP TRIGGER IF EXISTS trg_block_direct_security_profile_change ON public.profiles;

CREATE TRIGGER trg_block_direct_security_profile_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.block_direct_security_profile_change();

DROP FUNCTION IF EXISTS public.block_direct_2fa_profile_change();

-- ------------------------------------------------------------
-- 3.2 is_admin() — falha fechada com 2FA pendente
--
-- O middleware NÃO cobre rotas /api (o matcher exclui "api/"), então
-- uma sessão de admin logada mas sem concluir o 2FA continuava com
-- acesso de administrador por API.
--
-- Regra: admin com `email_2fa_enabled` ativo só conta como admin se
-- `two_fa_verified_at` estiver preenchido. O login limpa o timestamp,
-- portanto equivale a "esta sessão passou pelo desafio" — sem janela de
-- tempo que derrubaria o administrador no meio do trabalho.
--
-- Mantém LANGUAGE sql e a assinatura: dezenas de policies RLS chamam
-- esta função, então é CREATE OR REPLACE (nunca DROP).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid()
      AND role = 'admin'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.email_2fa_enabled IS TRUE
      AND p.two_fa_verified_at IS NULL
  );
$$;

-- ------------------------------------------------------------
-- 3.3 is_partner() — remove o ramo forjável
--
-- O ramo `profiles.partner_id` aceitava QUALQUER valor não nulo: um
-- usuário podia fazer UPDATE no próprio perfil e ganhar o painel
-- /parceiro (e o RLS indexado em partner_id daquele parceiro).
-- Não existe código que grave esse campo — ele é preenchido só por
-- admin/SQL. Quem dependia dele deve migrar para `user_roles.partner_id`.
-- (Ram4 `user_roles` não é gravável pelo usuário: não há policy de
--  INSERT/UPDATE para papel comum.)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_partner()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.partners
      WHERE user_id = auth.uid()
        AND active IS DISTINCT FROM false
    )
    OR EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid()
        AND partner_id IS NOT NULL
    );
$$;

COMMENT ON FUNCTION public.is_partner() IS
  'Retorna true se o usuário autenticado tem acesso ao painel /parceiro. Não confia em profiles.partner_id (autoatribuível).';

-- ------------------------------------------------------------
-- 3.4 RPCs de ciclo de vida do 2FA
--
-- O UPDATE direto em profiles é bloqueado pela trigger 3.1 para o
-- cliente. Estas funções SECURITY DEFINER rodam como `postgres` e,
-- por isso, são o caminho autorizado para o próprio usuário alterar
-- SOMENTE o seu registro (filtrado por auth.uid()).
-- ------------------------------------------------------------

-- Chamada no login: a nova sessão começa sem o desafio concluído.
CREATE OR REPLACE FUNCTION public.reset_my_2fa_verification()
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado';
  END IF;

  UPDATE public.profiles
  SET two_fa_verified_at = NULL
  WHERE id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.reset_my_2fa_verification() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_my_2fa_verification() TO authenticated;

COMMENT ON FUNCTION public.reset_my_2fa_verification() IS
  'Limpa two_fa_verified_at do PRÓPRIO usuário. Usada ao entrar (login) e ao sair (logout).';

-- Ativar/desativar 2FA do próprio usuário.
CREATE OR REPLACE FUNCTION public.set_my_2fa_enabled(p_enabled boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado';
  END IF;
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'Parâmetro obrigatório';
  END IF;

  SELECT pr.email_2fa_enabled INTO v_current
  FROM public.profiles pr
  WHERE pr.id = auth.uid();

  -- Desativar é sensível: exige sessão que já passou pelo desafio.
  -- Sem isto, uma sessão roubada desligaria o 2FA sem o código.
  IF p_enabled = false AND COALESCE(v_current, false) = true THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.profiles pr
      WHERE pr.id = auth.uid()
        AND pr.two_fa_verified_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'Conclua a verificação em duas etapas antes de desativar';
    END IF;
  END IF;

  UPDATE public.profiles
  SET email_2fa_enabled  = p_enabled,
      two_fa_verified_at = NULL
  WHERE id = auth.uid();
END;
$$;

REVOKE ALL ON FUNCTION public.set_my_2fa_enabled(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_2fa_enabled(boolean) TO authenticated;

COMMENT ON FUNCTION public.set_my_2fa_enabled(boolean) IS
  'Ativa/desativa o 2FA do próprio usuário. Desativar exige two_fa_verified_at preenchido.';

-- ============================================================
-- FIM DA SEÇÃO DA TAREFA 3
-- ============================================================


-- ============================================================
-- TAREFA 4 — Integridade financeira
-- ============================================================

-- ------------------------------------------------------------
-- 4.1 Índice único de idempotência de pagamento
--     A pré-condição da Seção 0 garante que não há duplicados.
-- ------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_history_mp_payment_id
  ON public.payment_history (mp_payment_id)
  WHERE mp_payment_id IS NOT NULL;

-- ------------------------------------------------------------
-- 4.2 apply_so_payment — serializa por OS (FOR UPDATE)
--
-- Antes: SELECT sem lock -> duas chamadas concorrentes liam o mesmo
-- `amount_paid` e gravavam `antigo + valor` (lost update), e ambas
-- passavam pela checagem de idempotência antes de qualquer INSERT
-- (duplo crédito do mesmo mp_payment_id).
--
-- O lock por linha serializa as chamadas da mesma OS; a checagem de
-- idempotência passa a acontecer DEPOIS do lock, e o índice único
-- 4.1 é a última linha de defesa.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_so_payment(
  p_service_order_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_mp_payment_id text
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_new_paid numeric;
  v_new_remaining numeric;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'apply_so_payment: não autorizado';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor do pagamento deve ser maior que zero';
  END IF;

  -- Lock da linha: duas chamadas da mesma OS passam a ser sequenciais.
  SELECT * INTO v_so FROM public.service_orders
  WHERE id = p_service_order_id
  FOR UPDATE;

  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  -- Idempotência checada APÓS o lock.
  IF p_mp_payment_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.payment_history
    WHERE mp_payment_id = p_mp_payment_id AND status = 'approved'
  ) THEN
    RETURN true;
  END IF;

  INSERT INTO public.payment_history (service_order_id, amount, payment_method, mp_payment_id, status, paid_at)
  VALUES (p_service_order_id, p_amount, p_payment_method, p_mp_payment_id, 'approved', now());

  v_new_paid := COALESCE(v_so.amount_paid, 0) + p_amount;
  v_new_remaining := GREATEST(COALESCE(v_so.total, 0) - v_new_paid, 0);

  UPDATE public.service_orders SET
    amount_paid = v_new_paid,
    remaining_amount = v_new_remaining,
    payment_method = p_payment_method,
    payment_status = CASE WHEN v_new_remaining <= 0 THEN 'paid' ELSE 'partial' END,
    mp_payment_ids = CASE
      WHEN p_mp_payment_id IS NULL THEN mp_payment_ids
      ELSE COALESCE(mp_payment_ids, '{}') || p_mp_payment_id
    END,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$;

-- ------------------------------------------------------------
-- 4.3 register_so_payment — mesmo problema de corrida no
--     pagamento manual (dinheiro/PIX/cartão feito pelo parceiro).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_so_payment(
  p_service_order_id uuid,
  p_amount numeric,
  p_method text,
  p_note text DEFAULT NULL
) RETURNS boolean AS $$
DECLARE
  v_so service_orders%ROWTYPE;
  v_new_amount_paid numeric;
  v_new_payment_status text;
  v_payment_entry jsonb;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'register_so_payment: não autorizado';
  END IF;

  SELECT * INTO v_so FROM service_orders WHERE id = p_service_order_id FOR UPDATE;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor do pagamento deve ser maior que zero';
  END IF;

  v_payment_entry := jsonb_build_object(
    'date', now()::text,
    'amount', p_amount,
    'method', p_method,
    'note', p_note
  );

  v_new_amount_paid := COALESCE(v_so.amount_paid, 0) + p_amount;

  IF v_new_amount_paid >= COALESCE(v_so.total, 0) AND COALESCE(v_so.total, 0) > 0 THEN
    v_new_payment_status := 'paid';
    v_new_amount_paid := COALESCE(v_so.total, 0);
  ELSIF v_new_amount_paid > 0 THEN
    v_new_payment_status := 'partial';
  ELSE
    v_new_payment_status := 'pending';
  END IF;

  UPDATE service_orders
  SET
    amount_paid = v_new_amount_paid,
    remaining_amount = GREATEST(COALESCE(v_so.total, 0) - v_new_amount_paid, 0),
    payment_status = v_new_payment_status,
    payment_method = p_method,
    payments = COALESCE(payments, '[]'::jsonb) || v_payment_entry,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ------------------------------------------------------------
-- 4.4 Guarda de colunas financeiras de order_items
--
-- A trigger anterior (trg_block_order_items_payment_status) cobria
-- APENAS `payment_status` e APENAS em UPDATE. Um cliente podia:
--   * INSERT de item já nascendo `payment_status='pago'`;
--   * UPDATE de `amount_paid`/`payments` sem tocar o status.
--
-- Cobre agora INSERT + UPDATE. `payment_method` continua livre (é
-- escolha do cliente no checkout).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_order_item_financial_columns()
RETURNS trigger
-- INVOKER: ver comentário em block_direct_security_profile_change.
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_privileged boolean;
BEGIN
  v_privileged :=
    current_user IN ('service_role', 'postgres', 'supabase_admin')
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_admin();

  IF v_privileged THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.amount_paid, 0) <> 0
       OR COALESCE(NEW.payment_status, 'pendente') NOT IN ('pendente', 'cancelado')
       OR (NEW.payments IS NOT NULL AND NEW.payments <> '[]'::jsonb) THEN
      RAISE EXCEPTION 'Itens de pedido não podem nascer com pagamento registrado';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.amount_paid  IS DISTINCT FROM OLD.amount_paid
     OR NEW.payments     IS DISTINCT FROM OLD.payments THEN
    RAISE EXCEPTION 'Pagamento do item só pode ser registrado pelas rotinas de cobrança';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_order_items_payment_status ON public.order_items;
DROP TRIGGER IF EXISTS trg_guard_order_item_financial      ON public.order_items;

CREATE TRIGGER trg_guard_order_item_financial
  BEFORE INSERT OR UPDATE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_order_item_financial_columns();

DROP FUNCTION IF EXISTS public.block_order_items_payment_status();

-- ------------------------------------------------------------
-- 4.5 service_orders — guarda de INSERT
--
-- Já existia guarda de UPDATE (block_so_financial_change, mantida),
-- mas nada impedia o INSERT de uma OS já nascendo paga — exatamente o
-- que o checkout fazia (`payment_status: "pago"`).
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_service_order_payment_insert()
RETURNS trigger
-- INVOKER: ver comentário em block_direct_security_profile_change.
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_privileged boolean;
BEGIN
  v_privileged :=
    current_user IN ('service_role', 'postgres', 'supabase_admin')
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_admin();

  IF v_privileged THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.amount_paid, 0) <> 0
     OR COALESCE(NEW.payment_status, 'pending') <> 'pending'
     OR (NEW.payments IS NOT NULL AND NEW.payments <> '[]'::jsonb) THEN
    RAISE EXCEPTION 'Ordens de serviço não podem nascer com pagamento registrado';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_so_payment_insert ON public.service_orders;

CREATE TRIGGER trg_guard_so_payment_insert
  BEFORE INSERT ON public.service_orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_service_order_payment_insert();

-- ------------------------------------------------------------
-- 4.6 Sincronização OS → order_item
--
-- Três defeitos na versão anterior:
--   1) copiava `NEW.payment_status` (inglês: paid/partial/pending)
--      para order_items.payment_status, cujo CHECK só aceita
--      português (pago/pago_parcial/pendente/cancelado) -> a escrita
--      estourava a constraint;
--   2) rodava como SECURITY INVOKER, então a guarda do item barrava a
--      propagação feita pelo parceiro;
--   3) comparava item de produto com 'paid' (inglês) em vez de 'pago'.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.so_sync_order_item()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_id uuid;
  v_all_items_done boolean;
  v_all_services_paid boolean;
  v_item_payment_status text;
BEGIN
  IF NEW.order_item_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- CHECK de order_items é em português; o de service_orders, em inglês.
  v_item_payment_status := CASE NEW.payment_status
    WHEN 'paid'     THEN 'pago'
    WHEN 'partial'  THEN 'pago_parcial'
    WHEN 'pending'  THEN 'pendente'
    WHEN 'refunded' THEN 'cancelado'
    ELSE 'pendente'
  END;

  UPDATE public.order_items SET
    service_order_id = NEW.id,
    partner_id = COALESCE(NEW.accepted_by, NEW.partner_id),
    status = CASE NEW.status
      WHEN 'offered' THEN 'pendente'
      WHEN 'accepted' THEN 'em_andamento'
      WHEN 'in_progress' THEN 'em_andamento'
      WHEN 'completed' THEN 'concluido'
      WHEN 'cancelled' THEN 'cancelado'
      ELSE status
    END,
    completed_at = CASE WHEN NEW.status = 'completed' THEN NEW.completed_at ELSE completed_at END,
    payment_status = v_item_payment_status,
    amount_paid = NEW.amount_paid,
    payment_method = NEW.payment_method,
    remaining_amount = NEW.remaining_amount
  WHERE id = NEW.order_item_id;

  SELECT order_id INTO v_order_id FROM public.order_items WHERE id = NEW.order_item_id;

  IF v_order_id IS NOT NULL AND NEW.status = 'completed' THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM public.order_items oi
      WHERE oi.order_id = v_order_id
        AND oi.item_type = 'servico'
        AND oi.status <> 'concluido'
    ) INTO v_all_items_done;

    IF v_all_items_done THEN
      SELECT NOT EXISTS (
        SELECT 1 FROM public.order_items oi
        WHERE oi.order_id = v_order_id
          AND oi.item_type = 'produto'
          AND oi.payment_status <> 'pago'
          AND oi.status NOT IN ('concluido', 'entregue')
      ) INTO v_all_services_paid;

      IF v_all_services_paid THEN
        UPDATE public.orders SET
          status = 'concluido',
          updated_at = now()
        WHERE id = v_order_id;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.so_sync_order_item() IS
  'Sincroniza service_orders → order_items + orders. Converte payment_status inglês→português e roda como definer para a guarda do item não barrar a propagação.';

-- A trigger original só disparava quando `status` mudava. Pagamentos
-- (apply_so_payment / register_so_payment) não alteram `status`, então o
-- valor pago nunca chegava ao item do pedido. Agora dispara também
-- quando qualquer coluna sincronizada muda.
DROP TRIGGER IF EXISTS trg_so_sync_order_item ON public.service_orders;

CREATE TRIGGER trg_so_sync_order_item
  AFTER UPDATE ON public.service_orders
  FOR EACH ROW
  WHEN (
    OLD.status           IS DISTINCT FROM NEW.status
    OR OLD.payment_status IS DISTINCT FROM NEW.payment_status
    OR OLD.amount_paid    IS DISTINCT FROM NEW.amount_paid
    OR OLD.remaining_amount IS DISTINCT FROM NEW.remaining_amount
    OR OLD.payment_method IS DISTINCT FROM NEW.payment_method
    OR OLD.completed_at   IS DISTINCT FROM NEW.completed_at
    OR OLD.accepted_by    IS DISTINCT FROM NEW.accepted_by
  )
  EXECUTE FUNCTION public.so_sync_order_item();

-- ------------------------------------------------------------
-- 4.7 Pedido não pode ser concluído com produto por pagar
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_order_completion()
RETURNS trigger
-- INVOKER: ver comentário em block_direct_security_profile_change.
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_privileged boolean;
BEGIN
  v_privileged :=
    current_user IN ('service_role', 'postgres', 'supabase_admin')
    OR COALESCE(auth.role(), '') = 'service_role'
    OR public.is_admin();

  IF v_privileged THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'concluido' AND OLD.status IS DISTINCT FROM 'concluido' THEN
    IF EXISTS (
      SELECT 1 FROM public.order_items oi
      WHERE oi.order_id = NEW.id
        AND oi.item_type = 'produto'
        AND COALESCE(oi.payment_status, 'pendente') <> 'pago'
        AND COALESCE(oi.status, '') NOT IN ('concluido', 'entregue')
    ) THEN
      RAISE EXCEPTION 'Pedido não pode ser concluído com itens de produto pendentes de pagamento';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_order_completion ON public.orders;

CREATE TRIGGER trg_guard_order_completion
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.guard_order_completion();

-- ------------------------------------------------------------
-- 4.8 Exclusão de pedido com pagamento é proibida
--
-- A RPC anterior deixava o dono/admin apagar pedido pago (e seus
-- itens), apagando junto o rastro financeiro.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_order_with_items(p_order_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_owner uuid;
BEGIN
  SELECT user_id INTO v_order_owner
  FROM public.orders
  WHERE id = p_order_id;

  IF v_order_owner IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;

  IF NOT (public.is_admin() OR auth.uid() = v_order_owner) THEN
    RAISE EXCEPTION 'Sem permissão para deletar este pedido';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.order_items oi
    WHERE oi.order_id = p_order_id
      AND (COALESCE(oi.amount_paid, 0) > 0
           OR oi.payment_status IN ('pago', 'pago_parcial'))
  ) OR EXISTS (
    SELECT 1 FROM public.service_orders so
    WHERE so.order_id = p_order_id
      AND (COALESCE(so.amount_paid, 0) > 0
           OR so.payment_status IN ('paid', 'partial'))
  ) THEN
    RAISE EXCEPTION 'Pedido com pagamento registrado não pode ser excluído';
  END IF;

  DELETE FROM public.order_items WHERE order_id = p_order_id;
  DELETE FROM public.orders WHERE id = p_order_id;
END;
$$;

-- ------------------------------------------------------------
-- 4.9 Notificação de pagamento recebido
--
-- `payment_received` era usado pelo código mas não constava no CHECK:
-- o INSERT de notificação falhava silenciosamente no caminho de erro.
-- ------------------------------------------------------------
-- A lista anterior desta seção omitia `payment_overdue`, gravado por
-- process_mp_preapproval_webhook ao pausar uma assinatura.
-- NOT VALID: valida escritas NOVAS sem exigir que linhas legadas (com
-- tipos antigos) já estejam conformes — evita abortar a migration.
ALTER TABLE public.partner_notifications DROP CONSTRAINT IF EXISTS partner_notifications_type_check;
ALTER TABLE public.partner_notifications
  ADD CONSTRAINT partner_notifications_type_check
  CHECK (type IN (
    'service_offer', 'offer_accepted', 'offer_expired', 'service_update',
    'payment_registered', 'payment_received', 'payment_overdue', 'rating_received',
    'chat_admin_waiting', 'chat_admin_joined', 'chat_admin_closed',
    'ficha_created', 'ficha_scheduled', 'ficha_completed',
    'promo_ending', 'plan_downgraded', 'plan_upgraded',
    'warranty_generated',
    'team_added', 'team_removed'
  )) NOT VALID;

-- ============================================================
-- FIM DA SEÇÃO DA TAREFA 4
-- ============================================================


-- ============================================================
-- TAREFA 5 — Intenções de pagamento idempotentes
--
-- Problema: a rota /pay montava a X-Idempotency-Key com
-- `${ref}-${amount}-${Date.now()}-${random}`. Cada clique, retry de
-- rede ou recarregamento gerava uma chave NOVA -> o Mercado Pago criava
-- outra cobrança (duplo pagamento). O fallback de split usava ainda
-- outra chave.
--
-- Solução: a chave passa a vir de um registro persistente. Tentativas
-- da MESMA intenção reutilizam a MESMA chave (o MP devolve a cobrança
-- original em vez de cobrar de novo), inclusive entre instâncias
-- serverless. Uma intenção aprovada nunca cobra de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payment_intents (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_intent_id   uuid NOT NULL,
  user_id            uuid NOT NULL,
  target_type        text NOT NULL CHECK (target_type IN ('order_item', 'order', 'service_order')),
  -- text porque order_items.id é integer e orders/service_orders são uuid
  target_id          text NOT NULL,
  amount             numeric(12,2) NOT NULL CHECK (amount > 0),
  attempt            integer NOT NULL DEFAULT 1 CHECK (attempt > 0),
  mp_idempotency_key text NOT NULL,
  status             text NOT NULL DEFAULT 'created'
                     CHECK (status IN ('created', 'processing', 'approved', 'rejected', 'failed')),
  mp_payment_id      text,
  error              text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- Uma intenção de cliente por alvo: é o que impede o duplo clique de
  -- criar duas intenções (e portanto duas cobranças) para o mesmo fim.
  CONSTRAINT payment_intents_client_target_key
    UNIQUE (client_intent_id, target_type, target_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_payment_intents_idempotency_key
  ON public.payment_intents (mp_idempotency_key);

CREATE INDEX IF NOT EXISTS idx_payment_intents_user
  ON public.payment_intents (user_id, created_at DESC);

ALTER TABLE public.payment_intents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payment_intents_select_own" ON public.payment_intents;
CREATE POLICY "payment_intents_select_own" ON public.payment_intents
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "payment_intents_service_role_all" ON public.payment_intents;
CREATE POLICY "payment_intents_service_role_all" ON public.payment_intents
  FOR ALL TO service_role USING (true) WITH CHECK (true);

COMMENT ON TABLE public.payment_intents IS
  'Intenção de cobrança com chave de idempotência estável. Tentativas da mesma intenção reutilizam a mesma X-Idempotency-Key no Mercado Pago.';

-- ------------------------------------------------------------
-- acquire_payment_intent
--
-- Cria (ou reutiliza) a intenção e devolve a chave a ser usada no MP.
-- A chave é sha256(id || ':' || attempt): estável durante a intenção,
-- única por tentativa. Depois de uma recusa, `attempt` é incrementado
-- por finish_payment_intent e a próxima aquisição gera chave nova —
-- permitindo nova cobrança legítima sem reutilizar a recusada.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.acquire_payment_intent(
  p_client_intent_id uuid,
  p_target_type text,
  p_target_id text,
  p_amount numeric
) RETURNS public.payment_intents
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_intent public.payment_intents;
  v_new_id uuid := gen_random_uuid();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não autenticado';
  END IF;

  IF p_client_intent_id IS NULL THEN
    RAISE EXCEPTION 'client_intent_id obrigatório';
  END IF;

  IF p_target_type NOT IN ('order_item', 'order', 'service_order') THEN
    RAISE EXCEPTION 'Alvo de pagamento inválido';
  END IF;

  IF p_target_id IS NULL OR btrim(p_target_id) = '' THEN
    RAISE EXCEPTION 'Alvo de pagamento obrigatório';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor inválido';
  END IF;

  -- A chave já nasce calculada a partir do id gerado aqui: nada de
  -- placeholder, que colidiria no índice único em inserções paralelas.
  INSERT INTO public.payment_intents (
    id, client_intent_id, user_id, target_type, target_id, amount, attempt,
    mp_idempotency_key, status
  )
  VALUES (
    v_new_id, p_client_intent_id, auth.uid(), p_target_type, p_target_id,
    round(p_amount, 2), 1,
    encode(sha256(convert_to(v_new_id::text || ':1', 'UTF8')), 'hex'),
    'created'
  )
  ON CONFLICT (client_intent_id, target_type, target_id) DO NOTHING;

  -- Lock da linha: duas requisições concorrentes da mesma intenção
  -- recebem exatamente a mesma chave.
  SELECT * INTO v_intent
  FROM public.payment_intents
  WHERE client_intent_id = p_client_intent_id
    AND target_type = p_target_type
    AND target_id = p_target_id
    AND user_id = auth.uid()
  FOR UPDATE;

  IF v_intent IS NULL THEN
    RAISE EXCEPTION 'Intenção de pagamento não encontrada para este usuário';
  END IF;

  -- O valor de uma intenção não pode mudar no meio do caminho: senão a
  -- mesma chave cobraria um valor diferente do que o cliente viu.
  IF v_intent.amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Esta intenção já existe com outro valor. Inicie um novo pagamento.';
  END IF;

  RETURN v_intent;
END;
$$;

REVOKE ALL ON FUNCTION public.acquire_payment_intent(uuid, text, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acquire_payment_intent(uuid, text, text, numeric) TO authenticated, service_role;

COMMENT ON FUNCTION public.acquire_payment_intent(uuid, text, text, numeric) IS
  'Devolve a intenção e a chave de idempotência estável para a cobrança no Mercado Pago.';

-- ------------------------------------------------------------
-- finish_payment_intent
--
-- Somente o servidor (service_role). Aprovado guarda o mp_payment_id;
-- recusado/falho incrementa `attempt` e regenera a chave para a próxima
-- tentativa. Aprovado é terminal: não reabre.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finish_payment_intent(
  p_intent_id uuid,
  p_status text,
  p_mp_payment_id text DEFAULT NULL,
  p_error text DEFAULT NULL
) RETURNS public.payment_intents
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_intent public.payment_intents;
  v_next_attempt integer;
  v_next_key text;
BEGIN
  IF COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     AND current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'finish_payment_intent: apenas o servidor';
  END IF;

  IF p_status NOT IN ('processing', 'approved', 'rejected', 'failed') THEN
    RAISE EXCEPTION 'Status inválido';
  END IF;

  SELECT * INTO v_intent FROM public.payment_intents WHERE id = p_intent_id FOR UPDATE;
  IF v_intent IS NULL THEN
    RAISE EXCEPTION 'Intenção não encontrada';
  END IF;

  -- Aprovado é terminal: reenvios não reabrem nem trocam a cobrança.
  IF v_intent.status = 'approved' THEN
    RETURN v_intent;
  END IF;

  v_next_attempt := v_intent.attempt;
  v_next_key := v_intent.mp_idempotency_key;

  IF p_status IN ('rejected', 'failed') THEN
    v_next_attempt := v_intent.attempt + 1;
    v_next_key := encode(
      sha256(convert_to(v_intent.id::text || ':' || v_next_attempt::text, 'UTF8')),
      'hex'
    );
  END IF;

  UPDATE public.payment_intents
  SET status = p_status,
      mp_payment_id = COALESCE(p_mp_payment_id, v_intent.mp_payment_id),
      error = left(COALESCE(p_error, ''), 500),
      attempt = v_next_attempt,
      mp_idempotency_key = v_next_key,
      updated_at = now()
  WHERE id = v_intent.id
  RETURNING * INTO v_intent;

  RETURN v_intent;
END;
$$;

REVOKE ALL ON FUNCTION public.finish_payment_intent(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_payment_intent(uuid, text, text, text) TO service_role;

COMMENT ON FUNCTION public.finish_payment_intent(uuid, text, text, text) IS
  'Fecha a intenção de pagamento. Aprovado é terminal; recusado/falho gera nova chave para a próxima tentativa.';

-- ============================================================
-- FIM DA SEÇÃO DA TAREFA 5
-- ============================================================


-- ============================================================
-- TAREFA 6 — Webhook do Mercado Pago
--
-- As duas RPCs abaixo estavam com GRANT para `authenticated`:
-- qualquer usuário logado podia chamá-las diretamente com um payload
-- inventado e forjar o estado de uma assinatura ou de um pagamento
-- (inclusive marcar cobranças como aprovadas).
--
-- Elas só são chamadas pela rota /api/mercadopago/webhook, que usa
-- service_role. Revogar o acesso do cliente fecha o caminho sem
-- precisar alterar o corpo das funções.
-- ============================================================

REVOKE EXECUTE ON FUNCTION public.process_mp_preapproval_webhook(text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_mp_preapproval_webhook(text, text, jsonb)
  TO service_role;

REVOKE EXECUTE ON FUNCTION public.process_mp_payment_webhook(text, text, text, numeric, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_mp_payment_webhook(text, text, text, numeric, jsonb)
  TO service_role;

COMMENT ON FUNCTION public.process_mp_preapproval_webhook(text, text, jsonb) IS
  'Somente service_role (rota de webhook). Nunca exponha a authenticated: forja estado de assinatura.';

COMMENT ON FUNCTION public.process_mp_payment_webhook(text, text, text, numeric, jsonb) IS
  'Somente service_role (rota de webhook). Nunca exponha a authenticated: forja pagamento aprovado.';

-- ============================================================
-- FIM DA SEÇÃO DA TAREFA 6
-- ============================================================
