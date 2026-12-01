-- ============================================================
-- CONFIGURAÇÃO DO ENVIO AUTOMÁTICO VIA send-email
-- ============================================================

-- O job pg_cron 9 (weekly-audit-send-emails) continua rodando às 09:15 BRT
-- Ele chama send_pending_audit_emails() que marca os relatórios como "enviados"
-- e retorna os dados para envio.

-- AGORA PRECISAMOS CHAMAR O send-email COM type=send_pending_audits
-- Como pg_cron não faz HTTP, temos 3 opções:

-- OPÇÃO 1: Vercel Cron (recomendado - gratuito)
-- No vercel.json do projeto frontend:
/*
{
  "crons": [
    {
      "path": "/api/cron/send-audit-emails",
      "schedule": "15 12 * * 1"  // 09:15 BRT = 12:15 UTC
    }
  ]
}
*/
-- E criar /api/cron/send-audit-emails que chama:
-- fetch('https://<project-ref>.supabase.co/functions/v1/send-email', {
--   method: 'POST',
--   headers: { 'Authorization': 'Bearer <service-role-key>', 'Content-Type': 'application/json' },
--   body: JSON.stringify({ type: 'send_pending_audits' })
-- })

-- OPÇÃO 2: GitHub Actions (gratuito)
-- .github/workflows/send-audit.yml:
/*
name: Send Audit Emails
on:
  schedule:
    - cron: '15 12 * * 1'  # 09:15 BRT
jobs:
  send:
    runs-on: ubuntu-latest
    steps:
      - run: |
          curl -X POST "https://<project-ref>.supabase.co/functions/v1/send-email" \
            -H "Authorization: Bearer ${{ secrets.SUPABASE_SERVICE_ROLE_KEY }}" \
            -H "Content-Type: application/json" \
            -d '{"type":"send_pending_audits"}'
*/

-- OPÇÃO 3: Supabase Edge Function + pg_cron wrapper (se net extension estiver disponível)
-- Como net não está disponível, não é possível direto do pg_cron.

-- OPÇÃO 4: Wrapper simples no app (Next.js API route + Vercel Cron)
-- Criar app/api/cron/send-audit-emails/route.ts:
/*
export async function GET() {
  const res = await fetch(
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/send-email`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ type: 'send_pending_audits' }),
    }
  );
  return Response.json(await res.json());
}
*/

-- RECOMENDAÇÃO: Use OPÇÃO 1 (Vercel Cron) - simples, gratuito, nativo no deploy.

-- =============================================
-- TESTE MANUAL AGORA:
-- =============================================
-- 1. No SQL Editor:
-- SELECT public.send_pending_audit_emails();
-- 
-- 2. Depois chame a Edge Function:
-- curl -X POST "https://<project-ref>.supabase.co/functions/v1/send-email" \
--   -H "Authorization: Bearer <service-role-key>" \
--   -H "Content-Type: application/json" \
--   -d '{"type":"send_pending_audits"}'
-- 
-- 3. Verifique:
-- SELECT id, emailed, emailed_at, email_error
-- FROM audit_reports ORDER BY created_at DESC LIMIT 1;