-- ============================================================
-- MIGRATION: Hardening de segurança (pré-lançamento)
-- Data: 2026-10-14
--
-- Fecha falhas achadas na revisão de segurança:
--   C1  is_admin() com backdoor de e-mail editável pelo usuário
--   C2  gate /private (corrigido no middleware; aqui garante is_admin() consistente)
--   C3  policies de admin do chat abertas a qualquer usuário logado
--   C4  order_items.payment_status editável pelo cliente
--   C5  RPCs de dinheiro sem autorização (apply/register_so_payment, etc.)
--   H4  parceiro alterando os próprios campos financeiros
--
-- Idempotente — pode ser rodada no SQL Editor do Supabase.
-- ============================================================

-- ------------------------------------------------------------
-- C1: remover o backdoor de e-mail do is_admin()
-- ------------------------------------------------------------
-- 1) Garante que os admins têm uma linha em user_roles (role='admin'),
--    para não perderem o acesso ao remover o check de e-mail.
INSERT INTO public.user_roles (user_id, role)
SELECT up.id, 'admin'::public.user_role_type
FROM public.user_private up
WHERE up.email IN ('bruno2004antoniotg@gmail.com', 'anthony.rudyson@gmail.com')
ON CONFLICT (user_id, role) DO NOTHING;

-- 2) Recria is_admin() APENAS com user_roles (sem o check de e-mail).
-- Usa CREATE OR REPLACE (NÃO DROP): dezenas de policies RLS dependem desta
-- função — um DROP quebraria tudo. OR REPLACE mantém as policies e troca só o corpo.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid()
      AND role = 'admin'
  );
$$;

-- Middleware chama is_admin() via RPC com a sessão do usuário.
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, anon, service_role;

-- Um usuário pode ler o PRÓPRIO papel (corrige lockout de gestores no /parceiro,
-- que lia user_roles e era bloqueado pelo RLS admin-only). Não expõe dados de terceiros.
DROP POLICY IF EXISTS "select_own_user_roles" ON public.user_roles;
CREATE POLICY "select_own_user_roles" ON public.user_roles FOR SELECT
  TO authenticated USING (user_id = auth.uid());

-- ------------------------------------------------------------
-- C3: chat — admin precisa ser is_admin(), não "tem linha em user_private"
-- ------------------------------------------------------------
DROP POLICY IF EXISTS "admin_sessions_all" ON public.chat_sessions;
CREATE POLICY "admin_sessions_all" ON public.chat_sessions FOR ALL
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admin_messages_all" ON public.chat_messages;
CREATE POLICY "admin_messages_all" ON public.chat_messages FOR ALL
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ------------------------------------------------------------
-- C4: travar order_items.payment_status (só o sistema/admin altera)
-- ------------------------------------------------------------
-- Fecha o exploit "PATCH payment_status='pago' sem pagar".
CREATE OR REPLACE FUNCTION public.block_order_items_payment_status()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
     AND COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'payment_status só pode ser alterado pelo sistema';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_order_items_payment_status ON public.order_items;
CREATE TRIGGER trg_block_order_items_payment_status
  BEFORE UPDATE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.block_order_items_payment_status();

-- ------------------------------------------------------------
-- C5: guards de autorização nas RPCs de dinheiro
-- ------------------------------------------------------------
-- apply_so_payment (usada pelo webhook/pay via service_role)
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
  -- Autorização: só o sistema (webhook/pagamento) ou admin.
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'apply_so_payment: não autorizado';
  END IF;

  SELECT * INTO v_so FROM public.service_orders WHERE id = p_service_order_id;
  IF v_so IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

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
    paid_at = CASE WHEN v_new_remaining <= 0 THEN now() ELSE paid_at END,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$;

-- register_so_payment (admin UI) — admin/sistema apenas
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

  SELECT * INTO v_so FROM service_orders WHERE id = p_service_order_id;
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
    v_new_payment_status := 'pago';
    v_new_amount_paid := COALESCE(v_so.total, 0);
  ELSIF v_new_amount_paid > 0 THEN
    v_new_payment_status := 'pago_parcial';
  ELSE
    v_new_payment_status := 'pendente';
  END IF;

  UPDATE service_orders
  SET
    amount_paid = v_new_amount_paid,
    payment_status = v_new_payment_status,
    payment_method = p_method,
    payments = COALESCE(payments, '[]'::jsonb) || v_payment_entry,
    updated_at = now()
  WHERE id = p_service_order_id;

  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- create_subscription_service_order — admin/sistema apenas (evita OS falsas)
CREATE OR REPLACE FUNCTION public.create_subscription_service_order(
  p_subscription_id uuid,
  p_partner_id uuid,
  p_client_user_id uuid,
  p_client_name text,
  p_client_cpf text DEFAULT NULL,
  p_client_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_scheduled_date timestamptz DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  v_so_id uuid;
  v_address text;
  v_sched timestamptz;
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'create_subscription_service_order: não autorizado';
  END IF;

  v_address := COALESCE(p_address, 'Endereço não informado');
  v_sched := COALESCE(p_scheduled_date, now());

  INSERT INTO service_orders (
    subscription_id, partner_id, client_name, client_cpf,
    client_phone, address, scheduled_date, status
  ) VALUES (
    p_subscription_id, p_partner_id, p_client_name, p_client_cpf,
    p_client_phone, v_address, v_sched,
    'assigned_partner'
  ) RETURNING id INTO v_so_id;

  RETURN v_so_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- get_partner_earnings — o parceiro só lê os próprios ganhos (admin lê todos)
CREATE OR REPLACE FUNCTION public.get_partner_earnings(
  p_partner_id uuid,
  p_start_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL
)
RETURNS TABLE (
  service_date timestamptz,
  service_name text,
  total_value numeric,
  commission_percentage numeric,
  partner_earnings numeric,
  payment_status text
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  IF COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM public.partners p WHERE p.id = p_partner_id AND p.user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'get_partner_earnings: não autorizado';
  END IF;

  RETURN QUERY
  SELECT
    so.completed_at,
    COALESCE(so.category, 'Serviço'),
    so.total,
    so.commission_percentage,
    so.partner_value,
    so.payment_status
  FROM public.service_orders so
  WHERE COALESCE(so.accepted_by, so.partner_id) = p_partner_id
    AND so.status = 'completed'
    AND (p_start_date IS NULL OR so.completed_at::date >= p_start_date)
    AND (p_end_date IS NULL OR so.completed_at::date <= p_end_date)
  ORDER BY so.completed_at DESC;
END;
$$;

-- ------------------------------------------------------------
-- H4: parceiro não altera os próprios campos financeiros
-- ------------------------------------------------------------
-- service_orders: bloqueia mudar valores financeiros sem ser admin/sistema.
CREATE OR REPLACE FUNCTION public.block_so_financial_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (NEW.commission_percentage IS DISTINCT FROM OLD.commission_percentage
      OR NEW.total IS DISTINCT FROM OLD.total
      OR NEW.amount_paid IS DISTINCT FROM OLD.amount_paid
      OR NEW.remaining_amount IS DISTINCT FROM OLD.remaining_amount
      OR NEW.payment_status IS DISTINCT FROM OLD.payment_status)
     AND COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Valores financeiros da OS só podem ser alterados pela administração';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_so_financial ON public.service_orders;
CREATE TRIGGER trg_block_so_financial
  BEFORE UPDATE ON public.service_orders
  FOR EACH ROW EXECUTE FUNCTION public.block_so_financial_change();

-- partners: comissão/conta MP não podem ser alteradas por terceiros.
-- O PRÓPRIO parceiro pode conectar a própria conta MP (mp_account_id) — o
-- callback OAuth usa a sessão do parceiro. Comissão exige admin/sistema.
CREATE OR REPLACE FUNCTION public.block_partner_financial_change()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.commission_percentage IS DISTINCT FROM OLD.commission_percentage
     AND COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Comissão só pode ser alterada pela administração';
  END IF;

  IF NEW.mp_account_id IS DISTINCT FROM OLD.mp_account_id
     AND COALESCE(auth.role(), current_user) NOT IN ('service_role', 'postgres')
     AND NOT public.is_admin()
     AND NOT EXISTS (
       SELECT 1 FROM public.partners p WHERE p.id = NEW.id AND p.user_id = auth.uid()
     ) THEN
    RAISE EXCEPTION 'Conta Mercado Pago só pode ser alterada pelo próprio parceiro ou admin';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_block_partner_financial ON public.partners;
CREATE TRIGGER trg_block_partner_financial
  BEFORE UPDATE ON public.partners
  FOR EACH ROW EXECUTE FUNCTION public.block_partner_financial_change();

-- ============================================================
-- Fim
-- ============================================================
