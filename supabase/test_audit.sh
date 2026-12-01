#!/usr/bin/env bash
# ============================================================
# Script de Teste da Auditoria Semanal
# Uso: ./test_audit.sh
# ============================================================

set -e

echo "🔍 Testando Auditoria Semanal - AR-Conserto"
echo ""

# 1. Verificar se pg_stat_statements está ativo
echo "1️⃣  Verificando extensões (net NÃO precisa)..."
psql -c "SELECT extname FROM pg_extension WHERE extname IN ('pg_stat_statements', 'pg_cron');"

# 2. Testar função run_weekly_audit
echo ""
echo "2️⃣  Executando run_weekly_audit()..."
REPORT_ID=$(psql -t -c "SELECT public.run_weekly_audit();" | xargs)
echo "   Report ID: $REPORT_ID"

# 3. Verificar relatório criado
echo ""
echo "3️⃣  Verificando relatório na tabela audit_reports..."
psql -c "
SELECT 
  id,
  report_type,
  emailed,
  created_at,
  jsonb_pretty(report_data->'business') as business,
  jsonb_pretty(report_data->'gargalos') as gargalos
FROM audit_reports 
WHERE id = '$REPORT_ID';
"

# 4. Testar summary
echo ""
echo "4️⃣  Testando get_audit_summary()..."
psql -c "SELECT public.get_audit_summary('$REPORT_ID');"

# 5. Testar send_pending_audit_emails
echo ""
echo "5️⃣  Executando send_pending_audit_emails()..."
psql -c "SELECT public.send_pending_audit_emails();"

# 6. Verificar se marcou como enviado
echo ""
echo "6️⃣  Verificando se marcou emailed=true..."
psql -c "
SELECT id, emailed, emailed_at, email_error
FROM audit_reports 
WHERE id = '$REPORT_ID';
"

# 7. Verificar jobs do cron
echo ""
echo "7️⃣  Verificando jobs pg_cron..."
psql -c "SELECT jobname, schedule, active FROM cron.job WHERE jobname IN ('weekly-audit', 'weekly-audit-send-emails');"

# 8. Testar Edge Function (requer deploy prévio)
echo ""
echo "8️⃣  Para testar Edge Function send-pending-audits:"
echo "   curl -X POST 'https://<project-ref>.supabase.co/functions/v1/send-pending-audits' \\"
echo "     -H 'Authorization: Bearer <service-role-key>' \\"
echo "     -H 'Content-Type: application/json' \\"
echo "     -d '{}'"

echo ""
echo "✅ Teste concluído! Verifique seu email."