# Design: Auditoria Semanal por Email — AR-Conserto

**Data:** 2026-11-25  
**Status:** Planejamento  
**Depende de:** Supabase (pg_cron + Edge Functions + SMTP), pg_stat_statements (extensão), pg_stat_user_tables

---

## 1. Arquitetura

```
pg_cron (toda seg09:00)
    │
    ▼
pg_stat_statements + queries de negócio
    │
    ▼
Edge Function `send-weekly-audit` (Deno)
    │
    ├── Monta HTML (template MJML/React Email)
    ├── Gera CSV anexado (supabase storage)
    │
    ▼
send-email (SMTP Resend/SendGrid/SMTP próprio)
    │
    ▼
Email para admin@arconserto.com
```

**Alternativa:** Vercel Cron + Next.js API Route (mesma lógica, só o scheduler muda).

---

## 2. Métricas Coletadas

### 2.1 Banco de Dados (pg_stat_*)

| Métrica | Fonte | Query SQL |
|---------|-------|-----------|
| **pg_stat_statements** | top 10 mais lentas | `SELECT query, calls, total_exec_time, mean_exec_time, stddev_exec_time FROM pg_stat_statements ORDER BY mean_exec_time DESC LIMIT 10;` |
| **Tabelas top 10** | pg_stat_user_tables | `SELECT relname, n_live_tup, n_dead_tup, last_autovacuum, last_autoanalyze FROM pg_stat_user_tables ORDER BY n_live_tup DESC LIMIT 10;` |
| **Índices não usados** | pg_stat_user_indexes | `SELECT indexrelname, idx_scan, idx_tup_read, idx_tup_fetch FROM pg_stat_user_indexes WHERE idx_scan = 0;` |
| **Conexões ativas** | pg_stat_database | `SELECT datname, numbackends, xact_commit, xact_rollback FROM pg_stat_database;` |
| **Deadlocks** | pg_stat_database | `SELECT datname, deadlocks FROM pg_stat_database WHERE deadlocks > 0;` |
| **Storage growth** | pg_database_size | `SELECT pg_size_pretty(pg_database_size(current_database()));` |

### 2.2 Métricas de Negócio (tabelas)

| Métrica | Query |
|---------|-------|
| **OS por status (7d)** | `SELECT status, COUNT(*) FROM service_orders WHERE created_at > NOW() - INTERVAL '7 days' GROUP BY status;` |
| **Ofertas criadas vs aceitas (7d)** | `SELECT COUNT(*) FILTER (WHERE status = 'offered') AS ofertadas, COUNT(*) FILTER (WHERE status = 'accepted') AS aceitas FROM service_orders WHERE created_at > NOW() - INTERVAL '7 days';` |
| **Taxa conversão** | `CAST(COUNT(*) FILTER (WHERE status = 'accepted') AS FLOAT) / NULLIF(COUNT(*) FILTER (WHERE status = 'offered'), 0) AS taxa_conversao` |
| **Faturamento 7d (comissão)** | `SELECT SUM(commission_value) FROM service_orders WHERE status = 'completed' AND completed_at > NOW() - INTERVAL '7 days';` |
| **Parceiros ativos** | `SELECT COUNT(*) FROM partners WHERE active = true;` |

### 2.3 Gargalos Detectados (auto-analysis)

| Regra | Detecção | Ação |
|-------|----------|------|
| Query sem índice | `pg_stat_statements` + `pg_stat_user_tables` → seq_scan > 0 && rows > 10k | **Sugerir índice** |
| Tabela sem vacuum | `last_autovacuum IS NULL` && `n_dead_tup > n_live_tup * 0.1` | **Avisar** |
| Lock > 5s | `pg_locks` snapshot diff | **Log crítico** |
| CPU > 80% | (cloud metrics / pg_stat_activity) | **Alerta** |
| Query > 1s p95 | `pg_stat_statements` p95 > 1000ms | **Otimizar** |

---

## 3. Implementação

### 3.1 SQL: Função `run_weekly_audit()`

```sql
CREATE OR REPLACE FUNCTION run_weekly_audit()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_report jsonb := '{}';
BEGIN
  -- Coleta métricas do banco
  SELECT jsonb_agg(
    jsonb_build_object(
      'query', query,
      'calls', calls,
      'mean_ms', mean_exec_time,
      'p95_ms', stddev_exec_time * 1.96 + mean_exec_time
    )
  ) INTO v_report->'db'->'slow_queries'
  FROM pg_stat_statements
  ORDER BY mean_exec_time DESC
  LIMIT 10;

  -- Tabelas top 10
  SELECT jsonb_agg(
    jsonb_build_object(
      'table', relname,
      'live', n_live_tup,
      'dead', n_dead_tup,
      'last_vacuum', last_autovacuum
    )
  ) INTO v_report->'db'->'top_tables'
  FROM pg_stat_user_tables
  ORDER BY n_live_tup DESC
  LIMIT 10;

  -- Métricas de negócio (últimos 7 dias)
  SELECT jsonb_build_object(
    'os_created', COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days'),
    'os_completed', COUNT(*) FILTER (WHERE status = 'completed' AND completed_at > NOW() - INTERVAL '7 days'),
    'offers_created', COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days'),
    'offers_accepted', COUNT(*) FILTER (WHERE status = 'accepted' AND accepted_at > NOW() - INTERVAL '7 days'),
    'conversion_rate', ROUND(
      CAST(COUNT(*) FILTER (WHERE status = 'accepted' AND accepted_at > NOW() - INTERVAL '7 days') AS FLOAT) /
      NULLIF(COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days'), 0) * 100,
      1
    )
  ) INTO v_report->'business'
  FROM service_orders;

  -- Salvar relatório no storage (opcional)
  INSERT INTO audit_reports (report_data, created_at)
  VALUES (v_report, NOW());

  -- Disparar email via Edge Function
  PERFORM net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/send-weekly-audit',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := v_report::jsonb
  );
END;
$$;
```

### 3.2 Edge Function: `send-weekly-audit` (Deno)

```typescript
// supabase/functions/send-weekly-audit/index.ts
import { serve } from "https://deno.land/std/http/server.ts";

serve(async (req) => {
  const audit = await req.json();
  
  const html = `
    <html>
      <body style="font-family: Arial, sans-serif; color: #333;">
        <h1 style="color: #C9A84C;">Auditoria Semanal AR-Conserto</h1>
        <h2>📊 Resumo Executivo</h2>
        <p>Período: ${new Date(Date.now() - 7*24*3600*1000).toLocaleDateString('pt-BR')} — ${new Date().toLocaleDateString('pt-BR')}</p>
        
        <h3>🎯 Negócio</h3>
        <ul>
          <li><strong>OS Criadas:</strong> ${audit.business?.os_created || 0}</li>
          <li><strong>OS Concluídas:</strong> ${audit.business?.os_completed || 0}</li>
          <li><strong>Taxa Conversão Ofertas:</strong> ${audit.business?.conversion_rate || 0}%</li>
        </ul>
        
        <h3>🔧 Banco de Dados</h3>
        <p><strong>Top 5 queries lentas (>500ms):</strong></p>
        <ol>
          ${audit.db?.slow_queries?.slice(0, 5).map((q: any) => 
            `<li><code>${q.query.substring(0, 100)}...</code> — ${q.mean_ms}ms média</li>`
          ).join('') || '<li>Nenhuma</li>'}
        </ol>
        
        <h3>⚠️ Gargalos Detectados</h3>
        ${audit.gargalos?.length ? 
          `<ul>${audit.gargalos.map((g: string) => `<li>${g}</li>`).join('')}</ul>` :
          '<p style="color: #22c55e;">✅ Nenhum gargalo crítico</p>'
        }
        
        <hr>
        <p style="color: #888; font-size: 12px;">
          Relatório completo: <a href="https://supabase.com/dashboard/project/<ref>/logs">Supabase Logs</a><br>
          Gerado automaticamente em ${new Date().toLocaleString('pt-BR')}
        </p>
      </body>
    </html>
  `;

  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${Deno.env.get('RESEND_API_KEY')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: 'AR-Conserto <auditoria@arconserto.com>',
      to: ['admin@arconserto.com'],
      subject: `[AUDITORIA SEMANAL] AR-Conserto — ${audit.business?.os_created || 0} OSs | ${audit.business?.conversion_rate || 0}% conversão`,
      html: html,
    }),
  });
});
```

### 3.3 pg_cron: Agendar toda segunda 9h

```sql
-- Habilitar extensão se necessário
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Agendar execução toda segunda às 09:00 (horário de Brasília)
SELECT cron.schedule(
  'weekly-audit',
  '0 9 * * 1',
  'SELECT run_weekly_audit();'
);

-- Confirmar agendamento
SELECT * FROM cron.job WHERE jobname = 'weekly-audit';
```

### 3.4 Storage: Tabela `audit_reports` (opcional, para histórico)

```sql
CREATE TABLE IF NOT EXISTS audit_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_data jsonb NOT NULL,
  created_at timestamptz DEFAULT NOW()
);

-- RLS: apenas admins
ALTER TABLE audit_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view audit reports" ON audit_reports
  FOR SELECT USING (public.is_admin());
```

---

## 4. Template HTML (React Email)

Arquivo `components/emails/AuditReport.tsx`:

```tsx
import { Html, Text, Section, Row, Column, Button } from '@react-email/components';

interface AuditProps {
  business: { os_created: number; os_completed: number; conversion_rate: number };
  db: { slow_queries: Array<{ query: string; mean_ms: number }> };
  gargalos: string[];
}

export default function AuditReport({ business, db, gargalos }: AuditProps) {
  return (
    <Html>
      <Section style={{ fontFamily: 'Arial, sans-serif' }}>
        <Text style={{ fontSize: 24, color: '#C9A84C', fontWeight: 'bold' }}>
          Auditoria Semanal AR-Conserto
        </Text>
        
        <Section style={{ marginTop: 20 }}>
          <Text style={{ fontSize: 18, fontWeight: 'bold' }}>🎯 Negócio</Text>
          <Row>
            <Column><Text>OS Criadas: <strong>{business.os_created}</strong></Text></Column>
            <Column><Text>Concluídas: <strong>{business.os_completed}</strong></Text></Column>
            <Column><Text>Taxa: <strong>{business.conversion_rate}%</strong></Text></Column>
          </Row>
        </Section>
        
        <Section style={{ marginTop: 20 }}>
          <Text style={{ fontSize: 18, fontWeight: 'bold' }}>⚠️ Gargalos</Text>
          {gargalos.length === 0 ? (
            <Text style={{ color: '#22c55e' }}>✅ Nenhum gargalo crítico</Text>
          ) : (
            gargalos.map((g, i) => <Text key={i}>• {g}</Text>)
          )}
        </Section>
      </Section>
    </Html>
  );
}
```

---

## 5. Setup Inicial (checklist)

- [ ] Habilitar extensão `pg_stat_statements` (se ainda não)
- [ ] Criar tabela `audit_reports`
- [ ] Deploy Edge Function `send-weekly-audit`
- [ ] Configurar variáveis `RESEND_API_KEY`, `SMTP_*` no Supabase
- [ ] Rodar migration `20261125000002_auditoria_semanal.sql`
- [ ] Testar manualmente: `SELECT run_weekly_audit();`
- [ ] Verificar email recebido
- [ ] Agendar pg_cron (após teste OK)

---

## 6. Extensões Futuras (v2)

- [ ] PDF anexado (via `puppeteer` na Edge Function)
- [ ] Dashboard web com histórico de auditorias
- [ ] Alertas em tempo real (Slack/Telegram) para deadlocks, CPU >90%
- [ ] Comparativo semana vs semana (crescimento de storage, queries novas lentas)
- [ ] Integrar com Sentry/PagerDuty para incidentes

---

## 7. Riscos & Mitigações

| Risco | Impacto | Mitigação |
|-------|---------|-----------|
| pg_stat_statements não habilitado | Não coleta métricas de query | Verificar no setup inicial |
| SMTP/Resend fora do ar | Email não chega | Retry 3x + fallback para email alternativo |
| pg_cron não disponível | Não agenda | Usar Vercel Cron como fallback |
| Query lenta durante auditoria | Sobrecarrega DB | Usar `pg_stat_statements` (não roda queries) + timeout 5s |
| Volume alto de dados | Email gigante | Limitar top 10-20 itens por seção |

---

**Estimativa de implementação:** 4-6 horas (SQL + Edge Function + template + testes + deploy)