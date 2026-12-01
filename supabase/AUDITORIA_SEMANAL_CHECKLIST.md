# Auditoria Semanal por Email - Checklist de Implementação

## 📋 Arquivos Criados

| Arquivo | Descrição |
|---------|-----------|
| `supabase/migrations/20261125000002_create_audit_reports.sql` | Tabela `audit_reports` + função `save_and_send_audit_report()` |
| `supabase/migrations/20261125000003_run_weekly_audit_function.sql` | **Core**: `run_weekly_audit()` + `get_audit_summary()` + `send_pending_audit_emails()` |
| `supabase/migrations/20261125000004_schedule_weekly_audit.sql` | **Dois jobs pg_cron**: auditoria (09:00) + envio emails (09:15) |
| `supabase/functions/send-pending-audits/index.ts` | Edge Function que busca relatórios pendentes e envia (HTML + CSV) |
| `supabase/test_audit.sh` | Script bash para testar via psql |
| `supabase/test-audit.mjs` | Script Node.js para testar via JS client |
| `supabase/AUDITORIA_SEMANAL_CHECKLIST.md` | Este arquivo |

---

## 🚀 Arquitetura (Supabase-native, sem `net` extension)

```
┌─────────────────────────────────────────────────────────────┐
│                    pg_cron (Supabase)                       │
├──────────────────────┬──────────────────────────────────────┤
│  09:00 BRT (12 UTC)  │  09:15 BRT (12:15 UTC)              │
│  weekly-audit        │  weekly-audit-send-emails            │
│  run_weekly_audit()  │  send_pending_audit_emails()         │
│  → salva em          │  → marca emailed=true                │
│  audit_reports       │  → dispara Edge Function             │
│  (emailed=false)     │      send-pending-audits             │
└──────────────────────┴──────────────────────────────────────┘
                                                      │
                                                      ▼
┌─────────────────────────────────────────────────────────────┐
│              Edge Function: send-pending-audits             │
│  1. Busca audit_reports WHERE emailed=false                 │
│  2. Para cada: gera HTML + CSV → Resend                     │
│  3. Atualiza emailed=true / email_error                     │
└─────────────────────────────────────────────────────────────┘
```

---

## 🚀 Passos para Implementar

### 1. Preparar Banco de Dados (SQL Editor do Supabase)

```sql
-- 1.1 Aplicar migrations na ordem:
-- Rode cada arquivo no SQL Editor OU use CLI:
supabase db reset  -- aplica todas as migrations

-- 1.2 Verificar extensões (net NÃO precisa):
SELECT extname FROM pg_extension WHERE extname IN ('pg_stat_statements', 'pg_cron');
-- Se pg_stat_statements não aparecer: Dashboard > Database > Extensions > Enable pg_stat_statements
```

### 2. Configurar Variáveis de Ambiente

No **Supabase Dashboard > Edge Functions > Secrets** (ou via CLI):

```bash
supabase secrets set RESEND_API_KEY=re_xxxxxxxxxxxxxxxx
supabase secrets set AUDIT_EMAIL_TO=admin@arconserto.com
supabase secrets set SUPABASE_PROJECT_REF=seu-project-ref
```

> **Resend:** Crie conta em resend.com > API Keys > Create. Domínio verificado = melhor deliverability.

### 3. Deploy das Edge Functions

```bash
# Instalar CLI se não tiver
npm i -g supabase

# Login
supabase login

# Link project
supabase link --project-ref seu-project-ref

# Deploy das DUAS funções
supabase functions deploy send-pending-audits
```

### 4. Testar Manualmente

**Opção A: Via SQL Editor**
```sql
-- 1. Executa auditoria e salva na tabela
SELECT public.run_weekly_audit();

-- 2. Verifica resultado
SELECT * FROM audit_reports ORDER BY created_at DESC LIMIT 1;

-- 3. Envia emails pendentes
SELECT public.send_pending_audit_emails();

-- 4. Verifica se marcou como enviado
SELECT id, emailed, emailed_at FROM audit_reports ORDER BY created_at DESC LIMIT 1;
```

**Opção B: Via Node.js**
```bash
cd supabase
npm install @supabase/supabase-js dotenv
# Crie .env com SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY
node test-audit.mjs
```

**Opção C: Via Bash**
```bash
cd supabase
chmod +x test_audit.sh
./test_audit.sh
```

### 5. Verificar Email

- Assunto: `[AUDITORIA SEMANAL] AR-Conserto — X OSs • Y% conversão • 123 MB`
- HTML com KPIs, top queries, gargalos coloridos
- Anexo CSV com dados brutos

### 6. Verificar pg_cron Agendado

```sql
-- Ver jobs criados
SELECT jobname, schedule, active FROM cron.job 
WHERE jobname IN ('weekly-audit', 'weekly-audit-send-emails');

-- Ver logs de execução
SELECT * FROM cron.job_run_details 
WHERE jobid IN (SELECT jobid FROM cron.job WHERE jobname IN ('weekly-audit', 'weekly-audit-send-emails'))
ORDER BY start_time DESC LIMIT 10;
```

---

## 📊 O que o Email Contém

### Seção: KPIs Principais
- OS Criadas / Concluídas / Taxa Conversão / Comissão 7d

### Seção: Banco de Dados
- Tamanho do DB
- Conexões ativas/max
- Deadlocks na semana
- Índices não usados

### Seção: Top 5 Queries Mais Lentas
- Query truncada (200 chars)
- Tempo médio + P95 + Calls
- Colorido: 🔴 >1s | 🟡 500ms-1s | 🟢 <500ms

### Seção: Gargalos Detectados
- 🔴 High: Queries sem índice em tabela grande, conexões >80%
- 🟡 Medium: Tabelas sem vacuum, deadlocks
- 🟢 Low: Índices não usados (sugestão drop)

---

## ⚙️ Personalizações

### Mudar horário/dia
```sql
SELECT cron.unschedule('weekly-audit');
SELECT cron.unschedule('weekly-audit-send-emails');
SELECT cron.schedule('weekly-audit', '0 14 * * 3', 'SELECT public.run_weekly_audit();'); -- Quarta 14:00 UTC
SELECT cron.schedule('weekly-audit-send-emails', '15 14 * * 3', 'SELECT public.send_pending_audit_emails();');
```

### Adicionar mais destinatários
```bash
supabase secrets set AUDIT_EMAIL_TO="admin@arconserto.com,gerente@arconserto.com"
```

### Mudar período (ex: mensal)
```sql
SELECT public.run_weekly_audit(); -- usa 7 dias por padrão
-- Ou criar função custom:
SELECT public.save_and_send_audit_report(report_data, 'monthly', 30);
```

---

## 🔧 Troubleshooting

| Problema | Solução |
|----------|---------|
| `pg_stat_statements` não coletando | `CREATE EXTENSION pg_stat_statements;` + aguardar algumas horas |
| Email não chega | Verificar `RESEND_API_KEY`, domínio verificado, spam |
| `net.http_post` falha | **Não use** — arquitetura usa Edge Function separada |
| Cron não roda | Verificar `SELECT * FROM cron.job_run_details WHERE jobname IN ('weekly-audit', 'weekly-audit-send-emails');` |
| Função RPC não existe | `supabase db reset` ou aplicar migration manualmente |
| Edge Function timeout | Aumentar timeout no Supabase Dashboard ou reduzir limite de relatórios por execução |

---

## 📁 Estrutura Final

```
supabase/
├── migrations/
│   ├── 20261125000002_create_audit_reports.sql
│   ├── 20261125000003_run_weekly_audit_function.sql
│   └── 20261125000004_schedule_weekly_audit.sql
├── functions/
│   └── send-pending-audits/
│       └── index.ts
├── test_audit.sh
├── test-audit.mjs
└── AUDITORIA_SEMANAL_CHECKLIST.md
```

---

## ✅ Checklist Final

- [ ] Migrations aplicadas (`supabase db reset` ou SQL Editor)
- [ ] Extensões ativas: `pg_stat_statements`, `pg_cron` (`net` NÃO necessário)
- [ ] Secrets configurados: `RESEND_API_KEY`, `AUDIT_EMAIL_TO`, `SUPABASE_PROJECT_REF`
- [ ] Edge Function deployada: `supabase functions deploy send-pending-audits`
- [ ] Teste manual OK: `SELECT run_weekly_audit();` + `SELECT send_pending_audit_emails();` → email recebido
- [ ] pg_cron agendado: dois jobs ativos (`weekly-audit` + `weekly-audit-send-emails`)
- [ ] Próxima segunda 09:00 → auditoria roda, 09:15 → email automático chega

---

**Dúvidas?** Rode `node supabase/test-audit.mjs` para diagnóstico completo.