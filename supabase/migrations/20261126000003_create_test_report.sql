-- Criar relatório de teste pendente
INSERT INTO public.audit_reports (report_type, report_data, emailed)
VALUES (
  'weekly',
  '{
    "db": {
      "size": { "database_size": "245 MB" },
      "connections": { "active_connections": 12, "max_connections": 100 },
      "errors": { "deadlocks_7d": 0 },
      "unused_indexes": [
        { "index": "idx_orders_old", "table": "orders", "size": "12 MB" },
        { "index": "idx_users_temp", "table": "users", "size": "4 MB" }
      ],
      "slow_queries": [
        { "query": "SELECT * FROM orders WHERE status = '\''pending'\'' ORDER BY created_at DESC", "calls": 1250, "mean_ms": 340, "p95_ms": 890, "total_ms": 425000 },
        { "query": "SELECT COUNT(*) FROM order_items oi JOIN orders o ON o.id = oi.order_id", "calls": 890, "mean_ms": 210, "p95_ms": 560, "total_ms": 186900 }
      ],
      "top_tables": [
        { "table": "orders", "live_rows": 15420, "dead_rows": 320, "last_vacuum": "2026-11-20 03:00:00" },
        { "table": "order_items", "live_rows": 48200, "dead_rows": 890, "last_vacuum": "2026-11-19 03:00:00" }
      ]
    },
    "business": {
      "os_created": 47,
      "os_completed": 38,
      "conversion_rate": 81,
      "revenue_7d": 12450.50,
      "partners": { "active_partners": 8, "total_partners": 12 }
    },
    "gargalos": [
      { "gargalo": "Query sem índice em orders.status (seq_scan > idx_scan)", "severity": "high" },
      { "gargalo": "Tabela order_items precisa de vacuum (890 dead rows)", "severity": "medium" },
      { "gargalo": "Índice idx_users_temp não utilizado há 30 dias", "severity": "low" },
      { "gargalo": "Conexões ativas em 12% do limite — OK", "severity": "low" },
      { "gargalo": "P95 de query em 890ms acima do ideal (500ms)", "severity": "high" },
      { "gargalo": "Backup último há 3 dias — ideal é diário", "severity": "medium" }
    ]
  }'::jsonb,
  false
)
RETURNING id, report_type, emailed;
