-- ============================================================
-- MIGRATION: Database Functions (RPC) para módulo Parceiros
-- Data: 2026-09-01
-- Descrição: Funções para criar OS, delegar, check-in,
--            completar, e gerar OSs de assinatura (cron)
-- ============================================================

-- ============================================================
-- 1. CRIAR OS DE CAMPO A PARTIR DE UM PEDIDO
-- ============================================================
CREATE OR REPLACE FUNCTION create_service_order(
  p_order_id uuid,
  p_partner_id uuid,
  p_client_name text,
  p_client_cpf text DEFAULT NULL,
  p_client_phone text DEFAULT NULL,
  p_address text DEFAULT NULL,
  p_scheduled_date timestamptz DEFAULT NULL,
  p_latitude decimal DEFAULT NULL,
  p_longitude decimal DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  v_so_id uuid;
  v_order orders%ROWTYPE;
  v_address text;
  v_sched timestamptz;
BEGIN
  -- Verificar se é admin
  IF NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin') THEN
    RAISE EXCEPTION 'Apenas administradores podem criar OSs de campo';
  END IF;

  -- Buscar dados do pedido
  SELECT * INTO v_order FROM orders WHERE id = p_order_id;
  IF v_order IS NULL THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;

  -- Usar endereço do pedido se não fornecido
  v_address := COALESCE(p_address, v_order.notes, 'Endereço não informado');
  v_sched := COALESCE(p_scheduled_date, now());

  -- Criar OS de campo
  INSERT INTO service_orders (
    order_id, partner_id, client_name, client_cpf,
    client_phone, address, scheduled_date, latitude, longitude, status
  ) VALUES (
    p_order_id, p_partner_id, p_client_name, p_client_cpf,
    p_client_phone, v_address, v_sched, p_latitude, p_longitude,
    'assigned_partner'
  ) RETURNING id INTO v_so_id;

  -- Atualizar partner_id no order_item correspondente
  UPDATE order_items
  SET partner_id = p_partner_id, service_order_id = v_so_id
  WHERE order_id = p_order_id AND item_type = 'servico';

  -- Atualizar partner_id no pedido
  UPDATE orders
  SET partner_id = p_partner_id
  WHERE id = p_order_id;

  RETURN v_so_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 2. CRIAR OS DE ASSINATURA (PARA CLIENTE SEM PEDIDO)
-- ============================================================
CREATE OR REPLACE FUNCTION create_subscription_service_order(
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

-- ============================================================
-- 3. DELEGAR OS PARA TÉCNICO
-- ============================================================
CREATE OR REPLACE FUNCTION delegate_service_order(
  p_so_id uuid,
  p_technician_id uuid
) RETURNS boolean AS $$
BEGIN
  -- Verificar se é gestor do parceiro
  IF NOT EXISTS (
    SELECT 1 FROM user_roles ur
    JOIN service_orders so ON so.partner_id = ur.partner_id
    WHERE ur.user_id = auth.uid()
    AND ur.role = 'partner_gestor'
    AND so.id = p_so_id
  ) THEN
    RAISE EXCEPTION 'Apenas o gestor do parceiro pode delegar OSs';
  END IF;

  -- Verificar se o técnico pertence ao mesmo parceiro
  IF NOT EXISTS (
    SELECT 1 FROM partner_technicians pt
    JOIN service_orders so ON so.partner_id = pt.partner_id
    WHERE pt.user_id = p_technician_id
    AND so.id = p_so_id
    AND pt.active = true
  ) THEN
    RAISE EXCEPTION 'Técnico não pertence a este parceiro';
  END IF;

  UPDATE service_orders
  SET technician_id = p_technician_id, status = 'assigned_tech', updated_at = now()
  WHERE id = p_so_id AND status = 'assigned_partner';

  RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 4. CHECK-IN DO TÉCNICO
-- ============================================================
CREATE OR REPLACE FUNCTION tech_checkin(
  p_so_id uuid,
  p_client_cpf_input text
) RETURNS boolean AS $$
DECLARE
  v_record service_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_record FROM service_orders WHERE id = p_so_id;

  IF v_record IS NULL THEN
    RAISE EXCEPTION 'OS não encontrada';
  END IF;

  IF v_record.technician_id != auth.uid() THEN
    RAISE EXCEPTION 'Esta OS não está atribuída a você';
  END IF;

  IF v_record.status != 'assigned_tech' THEN
    RAISE EXCEPTION 'OS não está no status correto para check-in';
  END IF;

  -- Validar CPF se cadastrado na OS
  IF v_record.client_cpf IS NOT NULL AND v_record.client_cpf != '' THEN
    IF v_record.client_cpf != p_client_cpf_input THEN
      RAISE EXCEPTION 'CPF do cliente não confere';
    END IF;
  END IF;

  UPDATE service_orders
  SET status = 'in_progress', checked_in_at = now(), updated_at = now()
  WHERE id = p_so_id AND status = 'assigned_tech';

  RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 5. COMPLETAR OS (COM VALIDAÇÃO DE EVIDÊNCIAS)
-- ============================================================
CREATE OR REPLACE FUNCTION complete_service_order(
  p_so_id uuid,
  p_tech_notes text,
  p_photos jsonb DEFAULT '[]',
  p_client_signature text DEFAULT NULL
) RETURNS boolean AS $$
DECLARE
  v_has_before boolean := false;
  v_has_after boolean := false;
  v_photo jsonb;
BEGIN
  -- Verificar se é o técnico da OS
  IF NOT EXISTS (
    SELECT 1 FROM service_orders
    WHERE id = p_so_id AND technician_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Esta OS não está atribuída a você';
  END IF;

  -- Verificar status
  IF NOT EXISTS (
    SELECT 1 FROM service_orders
    WHERE id = p_so_id AND status = 'in_progress'
  ) THEN
    RAISE EXCEPTION 'OS não está em andamento';
  END IF;

  -- Validar evidências obrigatórias
  FOR v_photo IN SELECT * FROM jsonb_array_elements(p_photos)
  LOOP
    IF (v_photo->>'photo_type') = 'before' THEN
      v_has_before := true;
    END IF;
    IF (v_photo->>'photo_type') = 'after' THEN
      v_has_after := true;
    END IF;
  END LOOP;

  IF NOT v_has_before THEN
    RAISE EXCEPTION 'É obrigatório ter pelo menos 1 foto ANTES do serviço';
  END IF;

  IF NOT v_has_after THEN
    RAISE EXCEPTION 'É obrigatório ter pelo menos 1 foto DEPOIS do serviço';
  END IF;

  IF p_tech_notes IS NULL OR trim(p_tech_notes) = '' THEN
    RAISE EXCEPTION 'O laudo técnico é obrigatório';
  END IF;

  IF p_client_signature IS NULL OR trim(p_client_signature) = '' THEN
    RAISE EXCEPTION 'A assinatura do cliente é obrigatória';
  END IF;

  UPDATE service_orders
  SET
    status = 'completed',
    tech_notes = p_tech_notes,
    photos = p_photos,
    client_signature = p_client_signature,
    completed_at = now(),
    updated_at = now()
  WHERE id = p_so_id AND status = 'in_progress' AND technician_id = auth.uid();

  RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 6. CANCELAR OS
-- ============================================================
CREATE OR REPLACE FUNCTION cancel_service_order(
  p_so_id uuid,
  p_reason text DEFAULT NULL
) RETURNS boolean AS $$
BEGIN
  -- Admin pode cancelar qualquer OS
  IF EXISTS (SELECT 1 FROM user_roles WHERE user_id = auth.uid() AND role = 'admin') THEN
    UPDATE service_orders
    SET status = 'cancelled', tech_notes = COALESCE(p_reason, tech_notes), updated_at = now()
    WHERE id = p_so_id AND status NOT IN ('completed', 'cancelled');
    RETURN FOUND;
  END IF;

  -- Gestor pode cancelar OSs do seu partner
  IF EXISTS (
    SELECT 1 FROM user_roles ur
    JOIN service_orders so ON so.partner_id = ur.partner_id
    WHERE ur.user_id = auth.uid()
    AND ur.role = 'partner_gestor'
    AND so.id = p_so_id
  ) THEN
    UPDATE service_orders
    SET status = 'cancelled', tech_notes = COALESCE(p_reason, tech_notes), updated_at = now()
    WHERE id = p_so_id AND status NOT IN ('completed', 'cancelled');
    RETURN FOUND;
  END IF;

  RAISE EXCEPTION 'Você não tem permissão para cancelar esta OS';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 7. GERAR OSs DE ASSINATURA (CRON JOB)
-- ============================================================
CREATE OR REPLACE FUNCTION generate_subscription_os()
RETURNS int AS $$
DECLARE
  v_sub RECORD;
  v_count int := 0;
  v_next_month date;
  v_profile profiles%ROWTYPE;
  v_address text;
  v_sched_date timestamptz;
BEGIN
  FOR v_sub IN
    SELECT s.*
    FROM subscriptions s
    WHERE s.status = 'active'
    AND s.next_billing <= CURRENT_DATE + INTERVAL '5 days'
  LOOP
    -- Buscar dados do cliente
    SELECT * INTO v_profile FROM profiles WHERE id = v_sub.client_user_id;

    -- Montar endereço
    IF v_profile.address IS NOT NULL THEN
      v_address := COALESCE(v_profile.address->>'rua', '') || ', ' ||
                   COALESCE(v_profile.address->>'numero', '') || ' - ' ||
                   COALESCE(v_profile.address->>'bairro', '') || ', ' ||
                   COALESCE(v_profile.address->>'localidade', '') || '/' ||
                   COALESCE(v_profile.address->>'uf', '');
    ELSE
      v_address := 'Endereço não cadastrado';
    END IF;

    -- Calcular data da visita
    v_sched_date := make_date(
      EXTRACT(YEAR FROM v_sub.next_billing)::int,
      EXTRACT(MONTH FROM v_sub.next_billing)::int,
      v_sub.billing_day
    )::timestamptz;

    -- Criar OS de campo
    INSERT INTO service_orders (
      subscription_id, partner_id, client_name, client_cpf,
      client_phone, address, scheduled_date, status
    ) VALUES (
      v_sub.id,
      v_sub.partner_id,
      COALESCE(v_profile.full_name, 'Cliente'),
      NULL,
      v_profile.phone,
      v_address,
      v_sched_date,
      'assigned_partner'
    );

    -- Calcular próximo mês
    v_next_month := v_sub.next_billing + INTERVAL '1 month';

    -- Atualizar next_billing
    UPDATE subscriptions
    SET next_billing = v_next_month, updated_at = now()
    WHERE id = v_sub.id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 8. BUSCAR TÉCNICOS DO PARCEIRO
-- ============================================================
CREATE OR REPLACE FUNCTION get_partner_technicians(p_partner_id uuid)
RETURNS TABLE (
  id uuid,
  user_id uuid,
  full_name text,
  email text,
  cpf text,
  active boolean
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    pt.id,
    pt.user_id,
    p.full_name,
    up.email,
    pt.cpf,
    pt.active
  FROM partner_technicians pt
  JOIN profiles p ON p.id = pt.user_id
  JOIN user_private up ON up.id = pt.user_id
  WHERE pt.partner_id = p_partner_id
  ORDER BY p.full_name;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 9. BUSCAR OSs DO TÉCNICO PARA HOJE
-- ============================================================
CREATE OR REPLACE FUNCTION get_tech_orders_today()
RETURNS TABLE (
  id uuid,
  client_name text,
  client_phone text,
  address text,
  latitude decimal,
  longitude decimal,
  scheduled_date timestamptz,
  status text,
  partner_name text
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    so.id,
    so.client_name,
    so.client_phone,
    so.address,
    so.latitude,
    so.longitude,
    so.scheduled_date,
    so.status,
    pt.name as partner_name
  FROM service_orders so
  JOIN partners pt ON pt.id = so.partner_id
  WHERE so.technician_id = auth.uid()
  AND so.scheduled_date::date = CURRENT_DATE
  AND so.status NOT IN ('completed', 'cancelled')
  ORDER BY so.scheduled_date;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================
-- 10. BUSCAR ESTATÍSTICAS DO PARCEIRO
-- ============================================================
CREATE OR REPLACE FUNCTION get_partner_stats(p_partner_id uuid)
RETURNS TABLE (
  total_os_today bigint,
  total_os_pending bigint,
  total_os_completed_month bigint,
  total_techs_active bigint,
  total_subs_active bigint
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM service_orders
     WHERE partner_id = p_partner_id
     AND scheduled_date::date = CURRENT_DATE
     AND status NOT IN ('completed', 'cancelled')),

    (SELECT COUNT(*) FROM service_orders
     WHERE partner_id = p_partner_id
     AND status IN ('assigned_partner', 'assigned_tech')),

    (SELECT COUNT(*) FROM service_orders
     WHERE partner_id = p_partner_id
     AND status = 'completed'
     AND completed_at >= date_trunc('month', now())),

    (SELECT COUNT(*) FROM partner_technicians
     WHERE partner_id = p_partner_id AND active = true),

    (SELECT COUNT(*) FROM subscriptions
     WHERE partner_id = p_partner_id AND status = 'active');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
