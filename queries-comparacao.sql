-- ============================================================
-- QUERIES DE COMPARAÇÃO: Pedidos vs Dashboard vs Relatórios
-- ============================================================
-- Execute UMA query de cada vez no SQL Editor do Supabase
-- (Sem CTEs, sem aliases dentro de bool_and - tudo coluna real)
--
-- Hoje = 2026-11-28
-- "Últimos 30 dias" = 2026-10-29 a 2026-11-28
-- "Último mês (calendário)" = mês anterior completo

-- ============================================================
-- QUERY 1: DADOS BRUTOS - Total de pedidos no banco
-- ============================================================
SELECT 
  count(*) as total_pedidos_banco,
  count(*) FILTER (WHERE status = 'cancelado') as cancelados,
  count(*) FILTER (WHERE status != 'cancelado') as nao_cancelados
FROM orders;

-- ============================================================
-- QUERY 2: PÁGINA PEDIDOS - "Últimos 30 dias"
-- (30 dias corridos + isFullyDelegated com so.order_item_id + estaOcultoDoGeral)
-- ============================================================
WITH pedidos_agg AS (
  SELECT 
    o.id,
    o.status,
    o.created_at,
    o.is_scheduled,
    MIN(CASE WHEN oi.scheduled_date IS NOT NULL THEN oi.scheduled_date::date END) as agendamento_data,
    bool_and(
      oi.item_type = 'servico' 
      AND (oi.partner_id IS NOT NULL OR oi.service_order_id IS NOT NULL OR so.order_item_id IS NOT NULL)
    ) as fully_delegated
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
  LEFT JOIN service_orders so ON so.order_id = o.id
  WHERE oi.item_type IS NOT NULL
  GROUP BY o.id, o.status, o.created_at, o.is_scheduled
)
SELECT 
  count(*) as pedidos_pagina_30dias,
  json_agg(id ORDER BY created_at DESC) as ids
FROM pedidos_agg
WHERE created_at >= NOW() - INTERVAL '30 days'
  AND NOT fully_delegated
  AND NOT (
    is_scheduled 
    AND agendamento_data IS NOT NULL 
    AND agendamento_data > CURRENT_DATE + INTERVAL '30 days'
  );

-- ============================================================
-- QUERY 3: DASHBOARD - "Pedidos no Período" (Último mês calendário)
-- ============================================================
WITH dashboard_agg AS (
  SELECT 
    o.id,
    o.status,
    o.created_at,
    bool_and(
      oi.item_type = 'servico' 
      AND (oi.partner_id IS NOT NULL OR oi.service_order_id IS NOT NULL)
    ) as fully_delegated
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
  WHERE oi.item_type IS NOT NULL
    AND o.created_at >= DATE_TRUNC('month', NOW() - INTERVAL '1 month')
    AND o.created_at <= NOW()
  GROUP BY o.id, o.status, o.created_at
)
SELECT 
  count(*) FILTER (WHERE NOT fully_delegated) as pedidos_no_periodo_dashboard,
  count(*) FILTER (WHERE NOT fully_delegated AND status IN ('pendente','orcamento_enviado','em_andamento')) as pedidos_pendentes_dashboard,
  json_agg(CASE WHEN NOT fully_delegated THEN id END ORDER BY created_at DESC) as ids
FROM dashboard_agg;

-- ============================================================
-- QUERY 4: DASHBOARD - "Pedidos Pendentes" (exclui hasPartnerOffer)
-- ============================================================
WITH dashboard_pend AS (
  SELECT 
    o.id,
    o.status,
    o.created_at,
    bool_and(
      oi.item_type = 'servico' 
      AND (oi.partner_id IS NOT NULL OR oi.service_order_id IS NOT NULL)
    ) as fully_delegated,
    bool_or(oi.service_order_id IS NOT NULL) as has_partner_offer
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
  WHERE oi.item_type IS NOT NULL
    AND o.created_at >= DATE_TRUNC('month', NOW() - INTERVAL '1 month')
    AND o.created_at <= NOW()
  GROUP BY o.id, o.status, o.created_at
)
SELECT 
  count(*) FILTER (WHERE NOT fully_delegated AND NOT has_partner_offer AND status IN ('pendente','orcamento_enviado','em_andamento')) as pedidos_pendentes_reais_dashboard
FROM dashboard_pend;

-- ============================================================
-- QUERY 5: RELATÓRIOS - "Pedidos" (Último mês, sem cancelados)
-- ============================================================
WITH relatorios_agg AS (
  SELECT 
    o.id,
    o.status,
    o.created_at,
    bool_and(
      oi.item_type = 'servico' 
      AND (oi.partner_id IS NOT NULL OR oi.service_order_id IS NOT NULL)
    ) as fully_delegated
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
  WHERE oi.item_type IS NOT NULL
    AND o.created_at >= DATE_TRUNC('month', NOW() - INTERVAL '1 month')
    AND o.created_at <= NOW()
  GROUP BY o.id, o.status, o.created_at
)
SELECT 
  count(*) FILTER (WHERE NOT fully_delegated AND status != 'cancelado') as pedidos_relatorios_mes,
  json_agg(CASE WHEN NOT fully_delegated AND status != 'cancelado' THEN id END ORDER BY created_at DESC) as ids
FROM relatorios_agg;

-- ============================================================
-- QUERY 6: RESUMO LADO A LADO (tudo junto)
-- ============================================================
WITH 
pedidos_agg AS (
  SELECT 
    o.id,
    o.status,
    o.created_at,
    o.is_scheduled,
    MIN(CASE WHEN oi.scheduled_date IS NOT NULL THEN oi.scheduled_date::date END) as agendamento_data,
    bool_and(
      oi.item_type = 'servico' 
      AND (oi.partner_id IS NOT NULL OR oi.service_order_id IS NOT NULL OR so.order_item_id IS NOT NULL)
    ) as fully_delegated_pedidos
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
  LEFT JOIN service_orders so ON so.order_id = o.id
  WHERE oi.item_type IS NOT NULL
  GROUP BY o.id, o.status, o.created_at, o.is_scheduled
),
dashboard_agg AS (
  SELECT 
    o.id,
    o.status,
    o.created_at,
    bool_and(
      oi.item_type = 'servico' 
      AND (oi.partner_id IS NOT NULL OR oi.service_order_id IS NOT NULL)
    ) as fully_delegated_dashboard,
    bool_or(oi.service_order_id IS NOT NULL) as has_partner_offer
  FROM orders o
  LEFT JOIN order_items oi ON oi.order_id = o.id
  WHERE oi.item_type IS NOT NULL
  GROUP BY o.id, o.status, o.created_at
)
SELECT 
  (SELECT count(*) FROM orders) as total_banco,
  (SELECT count(*) FROM orders WHERE status != 'cancelado') as total_sem_cancelados,
  
  (SELECT count(*) FROM pedidos_agg 
   WHERE created_at >= NOW() - INTERVAL '30 days'
     AND NOT fully_delegated_pedidos
     AND NOT (is_scheduled AND agendamento_data > CURRENT_DATE + INTERVAL '30 days')
  ) as pedidos_pagina_30dias,
  
  (SELECT count(*) FROM dashboard_agg 
   WHERE created_at >= DATE_TRUNC('month', NOW() - INTERVAL '1 month')
     AND created_at <= NOW()
     AND NOT fully_delegated_dashboard
  ) as dashboard_pedidos_periodo,
  
  (SELECT count(*) FROM dashboard_agg 
   WHERE created_at >= DATE_TRUNC('month', NOW() - INTERVAL '1 month')
     AND created_at <= NOW()
     AND NOT fully_delegated_dashboard
     AND NOT has_partner_offer
     AND status IN ('pendente','orcamento_enviado','em_andamento')
  ) as dashboard_pedidos_pendentes,
  
  (SELECT count(*) FROM dashboard_agg 
   WHERE created_at >= DATE_TRUNC('month', NOW() - INTERVAL '1 month')
     AND created_at <= NOW()
     AND NOT fully_delegated_dashboard
     AND status != 'cancelado'
  ) as relatorios_pedidos_mes
;