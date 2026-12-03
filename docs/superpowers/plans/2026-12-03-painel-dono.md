# Central do Dono / Painel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Criar uma central exclusiva do proprietário em `/private/painel` para monitorar erros, integrações, financeiro e assinaturas, mantendo valores individuais dos parceiros fora do alcance de administradores comuns.

**Architecture:** O Painel usa APIs próprias validadas no servidor por uma permissão `owner`. Sentry Cloud captura erros, Grafana Cloud recebe logs e métricas, e o Supabase continua sendo a fonte do financeiro e das assinaturas. Administradores continuam podendo ver e ativar planos, mas não recebem receita individual nem valores individuais de assinatura.

**Tech Stack:** Next.js 14, React 18, TypeScript, Supabase, Sentry SDK, OpenTelemetry/Grafana Cloud, Tailwind CSS, Playwright unit tests.

**Spec:** `docs/superpowers/specs/2026-12-03-painel-dono-design.md`

## Global Constraints

- Usar exclusivamente os planos gratuitos do Sentry e do Grafana Cloud.
- Não provisionar servidor dedicado nem infraestrutura auto-hospedada.
- Retenção esperada: 30 dias para erros do Sentry e 14 dias para logs/métricas do Grafana.
- O acesso ao Painel deve ser validado no servidor, não somente no navegador.
- Somente a conta proprietária pode consultar receita individual e valores individuais de assinatura.
- Administradores comums continuam podendo ver e ativar planos.
- Segredos do Sentry e do Grafana nunca podem aparecer em respostas de API ou no bundle do cliente.
- Logs e eventos devem ser sanitizados: não enviar token, senha, chave, CPF completo, número de cartão ou payload bruto do Mercado Pago.
- O Painel não pode quebrar quando Sentry ou Grafana estiver indisponível.
- Não alterar valores de planos ou executar cobranças fora dos fluxos administrativos existentes.

## Review Focus

- **Administrador comum consulta a API financeira:** deve receber `403` e nenhum valor individual. Testado no Task 2 e Task 8.
- **Sessão sem 2FA concluída:** APIs do Painel devem negar o acesso. Testado no Task 2.
- **Sentry/Grafana fora do ar:** o Painel deve continuar carregando financeiro e indicadores do Supabase. Testado no Task 8 e Task 9.
- **Logs contendo segredos:** a sanitização deve remover chaves sensíveis antes do envio. Testado no Task 3.
- **Valor do plano visível para administrador:** a tela `/private/parceiros/[id]` deve ocultar valores individuais para não-owner sem bloquear a ativação de planos. Testado no Task 10.

---

### Task 1: Permissão de proprietário no banco

**Files:**
- Create: `supabase/migrations/20261203000000_owner_role.sql`
- Test: `tests/unit/owner-authz.spec.ts`
- Create: `src/lib/owner-authz.ts`

**Interfaces:**
- Consumes: tabela existente `user_roles`, enum `user_role_type` e e-mail do proprietário já cadastrado.
- Produces:
  - `canAccessOwnerPanel(role: string | null | undefined): boolean`
  - RPC PostgreSQL `public.is_owner(): boolean`

- [x] **Step 1: Write the failing test**

```ts
import { expect, test } from "@playwright/test";
import { canAccessOwnerPanel } from "../../src/lib/owner-authz";

test("somente role owner acessa a central", () => {
  expect(canAccessOwnerPanel("owner")).toBe(true);
  expect(canAccessOwnerPanel("admin")).toBe(false);
  expect(canAccessOwnerPanel("partner_gestor")).toBe(false);
  expect(canAccessOwnerPanel(null)).toBe(false);
  expect(canAccessOwnerPanel(undefined)).toBe(false);
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/owner-authz.spec.ts`
Expected: FAIL because `src/lib/owner-authz.ts` does not exist.

- [x] **Step 3: Implement `canAccessOwnerPanel`**

Create `src/lib/owner-authz.ts` exporting:

```ts
export function canAccessOwnerPanel(role: string | null | undefined): boolean;
```

The function must compare only the database role value `owner`; it must not use email as authorization.

- [x] **Step 4: Create owner migration**

Create `supabase/migrations/20261203000000_owner_role.sql` with idempotent SQL that:

1. Adds `owner` to `public.user_role_type`.
2. Inserts `role = 'owner'` for the existing owner account identified by `bruno2004antoniotg@gmail.com`.
3. Creates or replaces `public.is_owner()` as `SECURITY DEFINER`, checking `public.user_roles.role = 'owner'` for `auth.uid()`.
4. Grants execute to `authenticated`, `anon` and `service_role`.
5. Keeps `is_admin()` unchanged.

- [x] **Step 5: Run test to verify it passes**

Run: `npm run test:unit -- tests/unit/owner-authz.spec.ts`
Expected: PASS.

- [x] **Step 6: Commit**

```bash
git add src/lib/owner-authz.ts tests/unit/owner-authz.spec.ts supabase/migrations/20261203000000_owner_role.sql
git commit -m "feat: adiciona permissão owner para o painel do proprietário"
```

---

### Task 2: Guarda owner-only para APIs

**Files:**
- Create: `src/lib/owner-api.ts`
- Test: `tests/unit/owner-api.spec.ts`

**Interfaces:**
- Consumes: `createServerSupabase()`, `requireVerified2FA()` e RPC `is_owner`.
- Produces:
  - `requireOwner(): Promise<{ ok: true; userId: string } | { ok: false; error: NextResponse }>`

- [x] **Step 1: Write the failing tests**

Test `requireOwner` with injected Supabase dependencies using a pure helper exported from the same module:

```ts
import { expect, test } from "@playwright/test";
import { evaluateOwnerAccess } from "../../src/lib/owner-api";

test("owner com sessão válida é autorizado", async () => {
  const result = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: { id: "owner-id" } }, error: null }),
    verifyTwoFa: async () => ({ ok: true }),
    isOwner: async () => ({ data: true, error: null }),
  });
  expect(result).toEqual({ ok: true, userId: "owner-id" });
});

test("admin comum é negado", async () => {
  const result = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: { id: "admin-id" } }, error: null }),
    verifyTwoFa: async () => ({ ok: true }),
    isOwner: async () => ({ data: false, error: null }),
  });
  expect(result.ok).toBe(false);
});

test("falha de auth ou RPC nega com fail-closed", async () => {
  const withoutUser = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: null }, error: new Error("no session") }),
    verifyTwoFa: async () => ({ ok: true }),
    isOwner: async () => ({ data: false, error: null }),
  });
  const twoFaPending = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: { id: "x" } }, error: null }),
    verifyTwoFa: async () => ({ ok: false }),
    isOwner: async () => ({ data: true, error: null }),
  });
  const rpcError = await evaluateOwnerAccess({
    getUser: async () => ({ data: { user: { id: "x" } }, error: null }),
    verifyTwoFa: async () => ({ ok: true }),
    isOwner: async () => ({ data: null, error: new Error("rpc failed") }),
  });
  expect(withoutUser.ok).toBe(false);
  expect(twoFaPending.ok).toBe(false);
  expect(rpcError.ok).toBe(false);
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/owner-api.spec.ts`
Expected: FAIL because `evaluateOwnerAccess` does not exist.

- [x] **Step 3: Implement `evaluateOwnerAccess` and `requireOwner`**

In `src/lib/owner-api.ts`, export:

```ts
export interface OwnerAccessDeps {
  getUser: () => Promise<{ data: { user: { id: string } | null }; error: unknown }>;
  verifyTwoFa: () => Promise<{ ok: boolean }>;
  isOwner: () => Promise<{ data: boolean | null; error: unknown }>;
}

export function evaluateOwnerAccess(deps: OwnerAccessDeps): Promise<
  { ok: true; userId: string } | { ok: false; reason: "unauthenticated" | "forbidden" }
>;

export function requireOwner(): Promise<
  { ok: true; userId: string } | { ok: false; error: NextResponse }
>;
```

`requireOwner` must use the server Supabase client, call `auth.getUser()`, then `requireVerified2FA()`, then RPC `is_owner`, and return `401` for missing session and `403` for pending 2FA, non-owner or RPC failure.

- [x] **Step 4: Run test to verify it passes**

Run: `npm run test:unit -- tests/unit/owner-api.spec.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/lib/owner-api.ts tests/unit/owner-api.spec.ts
git commit -m "feat: adiciona guarda owner-only para APIs do painel"
```

---

### Task 3: Sanitização e eventos de sistema

**Files:**
- Create: `src/lib/system-events.ts`
- Test: `tests/unit/system-events.spec.ts`

**Interfaces:**
- Consumes: nenhuma dependência externa.
- Produces:
  - `type SystemEventSeverity = "info" | "warning" | "error" | "critical"`
  - `type SystemEventSource = "api" | "webhook" | "cron" | "payment" | "push" | "ui"`
  - `sanitizeSystemEvent(input: unknown): SanitizedSystemEvent`

```ts
export interface SanitizedSystemEvent {
  source: SystemEventSource;
  severity: SystemEventSeverity;
  message: string;
  route?: string;
  externalId?: string;
  context?: Record<string, unknown>;
  occurredAt: string;
}
```

- [x] **Step 1: Write the failing tests**

```ts
import { expect, test } from "@playwright/test";
import { sanitizeSystemEvent } from "../../src/lib/system-events";

test("remove segredos e normaliza evento", () => {
  const result = sanitizeSystemEvent({
    source: "webhook",
    severity: "critical",
    message: "Falha no webhook",
    route: "/api/mercadopago/webhook",
    context: {
      authorization: "Bearer secret",
      password: "123",
      token: "abc",
      card_number: "4111111111111111",
      partner_id: "p-1",
    },
    occurredAt: "2026-12-03T12:00:00.000Z",
  });

  expect(result.source).toBe("webhook");
  expect(result.severity).toBe("critical");
  expect(result.route).toBe("/api/mercadopago/webhook");
  expect(result.context.partner_id).toBe("p-1");
  expect(JSON.stringify(result)).not.toContain("secret");
  expect(JSON.stringify(result)).not.toContain("4111111111111111");
});

test("rejeita valores inválidos com fail-closed", () => {
  expect(() => sanitizeSystemEvent(null)).toThrow();
  expect(() => sanitizeSystemEvent({ source: "invalid", severity: "error", message: "x" })).toThrow();
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/system-events.spec.ts`
Expected: FAIL because `sanitizeSystemEvent` does not exist.

- [x] **Step 3: Implement sanitizer and recorder**

In `src/lib/system-events.ts`:

- Validate `source` against the allowed union and `severity` against the allowed union.
- Limit message to 500 characters and route to 300 characters.
- Recursively redact keys matching `/token|authorization|password|secret|api[_-]?key|card|cpf|payload/i`.
- Truncate context to 20 keys and 10 KB serialized size.

- [x] **Step 4: Run test to verify it passes**

Run: `npm run test:unit -- tests/unit/system-events.spec.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/lib/system-events.ts tests/unit/system-events.spec.ts
git commit -m "feat: sanitiza e registra eventos do sistema"
```

---

### Task 4: Tabela local de eventos e resolução

**Files:**
- Create: `supabase/migrations/20261203000001_system_events.sql`
- Create: `src/lib/system-event-store.ts`
- Test: `tests/unit/system-event-store.spec.ts`

**Interfaces:**
- Consumes: `SanitizedSystemEvent` do Task 3.
- Produces:
  - `recordSystemEvent(event: SanitizedSystemEvent): Promise<void>`
  - `listSystemEvents(filters): Promise<SystemEventRow[]>`
  - `resolveSystemEvent(id: string, actorUserId: string): Promise<boolean>`

```ts
export interface SystemEventRow extends SanitizedSystemEvent {
  id: string;
  status: "open" | "resolved";
  resolvedAt: string | null;
}
```

- [x] **Step 1: Write the failing tests**

Test the pure filter builder exported from `system-event-store.ts`:

```ts
import { expect, test } from "@playwright/test";
import { buildSystemEventFilters } from "../../src/lib/system-event-store";

test("filtros do painel têm limites seguros", () => {
  const result = buildSystemEventFilters({ status: "open", severity: "critical", limit: 9999 });
  expect(result.status).toBe("open");
  expect(result.severity).toBe("critical");
  expect(result.limit).toBe(100);
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/system-event-store.spec.ts`
Expected: FAIL because `buildSystemEventFilters` does not exist.

- [x] **Step 3: Create `system_events` migration**

Create `supabase/migrations/20261203000001_system_events.sql` with:

- `id uuid primary key`
- `source text not null`
- `severity text not null`
- `message text not null`
- `route text`
- `external_id text`
- `context jsonb`
- `status text not null default 'open'` with check in `open`, `resolved`
- `created_at timestamptz not null default now()`
- `resolved_at timestamptz`
- `resolved_by uuid`
- RLS enabled with select/update policies only for `public.is_owner()`.
- Index on `(status, created_at desc)` and `(severity, created_at desc)`.

- [x] **Step 4: Implement store helpers**

In `src/lib/system-event-store.ts`, export `recordSystemEvent`, `buildSystemEventFilters`, `listSystemEvents` and `resolveSystemEvent`. Limit `limit` to 100 and use the service-role client only inside the store. `recordSystemEvent` must never throw to the caller.

- [x] **Step 5: Run test to verify it passes**

Run: `npm run test:unit -- tests/unit/system-event-store.spec.ts`
Expected: PASS.

- [x] **Step 6: Commit**

```bash
git add supabase/migrations/20261203000001_system_events.sql src/lib/system-event-store.ts tests/unit/system-event-store.spec.ts
git commit -m "feat: adiciona eventos locais do sistema com resolução owner-only"
```

---

### Task 5: Integração Sentry

**Files:**
- Modify: `package.json`
- Create: `sentry.client.config.ts`
- Create: `sentry.server.config.ts`
- Create: `instrumentation.ts`
- Modify: `next.config.js`
- Modify: `.env.example`

**Interfaces:**
- Consumes: `@sentry/nextjs`.
- Produces:
  - SDK inicializado em cliente e servidor.
  - Env vars `SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`.
  - Integração desativada quando `SENTRY_DSN` não estiver configurada.

- [x] **Step 1: Install Sentry SDK**

Run: `npm install @sentry/nextjs`
Expected: package added without changing unrelated dependencies.

- [x] **Step 2: Add server-safe Sentry configuration**

Create `sentry.client.config.ts` and `sentry.server.config.ts` using `Sentry.init` with:

- `dsn: process.env.SENTRY_DSN`
- `tracesSampleRate: 0.1`
- `environment: process.env.NODE_ENV`
- `sendDefaultPii: false`
- no beforeBreadcrumb that logs request bodies.

- [x] **Step 3: Initialize Sentry in instrumentation**

Create `instrumentation.ts` exporting `register()` that imports the appropriate Sentry configuration only when `SENTRY_DSN` exists.

- [x] **Step 4: Configure Next.js wrapper**

Modify `next.config.js` to wrap the exported config with `withSentryConfig` only when `SENTRY_DSN` exists. Disable source-map upload unless `SENTRY_AUTH_TOKEN` exists.

Also add the Sentry ingestion host parsed from `SENTRY_DSN` to the production CSP `connect-src` so browser errors can be sent.

- [x] **Step 5: Document environment variables**

Add the four Sentry variables to `.env.example` with empty values and comments explaining that the free Developer plan has a 30-day retention limit.

- [x] **Step 6: Run verification**

Run: `npm run typecheck`
Expected: PASS.

Run: `npm run test:unit -- tests/unit/owner-api.spec.ts`
Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add package.json package-lock.json sentry.client.config.ts sentry.server.config.ts instrumentation.ts next.config.js .env.example
git commit -m "feat: integra Sentry gratuito para erros do sistema"
```

---

### Task 6: Integração Grafana Cloud

**Files:**
- Modify: `package.json`
- Create: `src/lib/observability/grafana.ts`
- Create: `src/lib/observability/sentry-query.ts`
- Create: `src/lib/observability/grafana-query.ts`
- Create: `src/lib/observability/telemetry.ts`
- Modify: `instrumentation.ts`
- Modify: `.env.example`
- Test: `tests/unit/grafana-observability.spec.ts`

**Interfaces:**
- Consumes: OpenTelemetry SDK e endpoint OTLP do Grafana Cloud.
- Produces:
  - `shouldEnableGrafana(config: GrafanaConfig): boolean`
  - `buildGrafanaAuthHeader(username: string, password: string): string`
  - `initTelemetry(): void`
  - `sendGrafanaLog(event: SanitizedSystemEvent): Promise<void>`
  - `sendGrafanaMetric(name: string, value: number, attributes?: Record<string, string>): Promise<void>`
  - `interface GrafanaConfig { endpoint: string; username: string; password: string }`
  - `interface SentryIssue { id: string; title: string; level: string; count: number; lastSeen: string; permalink: string }`
  - `interface GrafanaLog { time: string; level: string; message: string; source: string }`
  - `fetchSentryIssues(deps?: SentryQueryDeps): Promise<SentryQueryResult>`
  - `fetchGrafanaLogs(deps?: GrafanaQueryDeps): Promise<GrafanaQueryResult>`

```ts
export interface SentryQueryDeps {
  fetchImpl?: typeof fetch;
  config?: { apiUrl: string; org: string; project: string; token: string };
}
export interface GrafanaQueryDeps {
  fetchImpl?: typeof fetch;
  config?: GrafanaConfig & { url: string };
}
export interface SentryQueryResult {
  available: boolean;
  issues: SentryIssue[];
}
export interface GrafanaQueryResult {
  available: boolean;
  logs: GrafanaLog[];
}
```
  - Env vars `SENTRY_API_URL`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`, `GRAFANA_CLOUD_URL`, `GRAFANA_CLOUD_OTLP_ENDPOINT`, `GRAFANA_CLOUD_OTLP_USERNAME`, `GRAFANA_CLOUD_OTLP_PASSWORD`.

- [x] **Step 1: Write the failing tests**

```ts
import { expect, test } from "@playwright/test";
import { buildGrafanaAuthHeader, shouldEnableGrafana } from "../../src/lib/observability/grafana";
import { fetchSentryIssues } from "../../src/lib/observability/sentry-query";
import { fetchGrafanaLogs } from "../../src/lib/observability/grafana-query";

test("Grafana fica desabilitado sem endpoint ou credenciais", () => {
  expect(shouldEnableGrafana({ endpoint: "", username: "u", password: "p" })).toBe(false);
  expect(shouldEnableGrafana({ endpoint: "https://otlp.example", username: "", password: "" })).toBe(false);
  expect(shouldEnableGrafana({ endpoint: "https://otlp.example", username: "u", password: "p" })).toBe(true);
});

test("header Basic é gerado sem expor senha no retorno", () => {
  const header = buildGrafanaAuthHeader("user", "password");
  expect(header.startsWith("Basic ")).toBe(true);
  expect(header).not.toContain("password");
});

test("respostas externas são normalizadas sem lançar erro", async () => {
  const sentry = await fetchSentryIssues({
    config: { apiUrl: "https://sentry.io/api/0", org: "org", project: "project", token: "token" },
    fetchImpl: async () => ({
      ok: true,
      json: async () => [{ id: "1", title: "Erro", level: "error", count: 2, lastSeen: "2026-12-03T12:00:00Z", permalink: "https://sentry.io/1" }],
    }),
  });
  const grafana = await fetchGrafanaLogs({
    config: { url: "https://grafana.example", endpoint: "", username: "u", password: "p" },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ data: { result: [{ values: [["1764792000000000000", "{\"level\":\"error\",\"message\":\"Falha\"}"]] }] } }),
    }),
  });
  expect(sentry.available).toBe(true);
  expect(sentry.issues[0].title).toBe("Erro");
  expect(grafana.available).toBe(true);
  expect(grafana.logs[0].message).toBe("Falha");
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/grafana-observability.spec.ts`
Expected: FAIL because functions do not exist.

- [x] **Step 3: Install OpenTelemetry packages**

Run: `npm install @opentelemetry/sdk-node @opentelemetry/sdk-logs @opentelemetry/sdk-metrics @opentelemetry/exporter-trace-otlp-http @opentelemetry/exporter-logs-otlp-http @opentelemetry/exporter-metrics-otlp-http @opentelemetry/resources @opentelemetry/semantic-conventions`

- [x] **Step 4: Implement Grafana client**

In `src/lib/observability/grafana.ts`, implement `shouldEnableGrafana`, `buildGrafanaAuthHeader`, `initTelemetry`, `sendGrafanaLog` and `sendGrafanaMetric`.

In `src/lib/observability/sentry-query.ts`, implement `fetchSentryIssues` with an injectable `fetchImpl`; map only `id`, `title`, `level`, `count`, `lastSeen` and `permalink`.

In `src/lib/observability/grafana-query.ts`, implement `fetchGrafanaLogs` with an injectable `fetchImpl`; map Loki timestamp nanoseconds to ISO time and parse only `level` and `message` from each log line.

Rules:

- Do not initialize or send anything when configuration is incomplete.
- Never throw from `sendGrafanaLog`, `sendGrafanaMetric`, `fetchSentryIssues` or `fetchGrafanaLogs`; external failures return `available: false` with an empty array.
- Never log the password or the generated authorization header.
- Use only server-side code.

- [x] **Step 5: Initialize telemetry**

Import `initTelemetry` from `instrumentation.ts` and call it once during server startup.

- [x] **Step 6: Document environment variables**

Add the three Grafana variables to `.env.example` and document the free-tier retention of 14 days.

- [x] **Step 7: Run verification**

Run: `npm run test:unit -- tests/unit/grafana-observability.spec.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS.

- [x] **Step 8: Commit**

```bash
git add package.json package-lock.json src/lib/observability/grafana.ts src/lib/observability/sentry-query.ts src/lib/observability/grafana-query.ts src/lib/observability/telemetry.ts instrumentation.ts .env.example tests/unit/grafana-observability.spec.ts
git commit -m "feat: integra Grafana Cloud gratuito para logs e métricas"
```

---

### Task 7: Cálculos financeiros exclusivos do proprietário

**Files:**
- Create: `src/lib/owner-finance.ts`
- Test: `tests/unit/owner-finance.spec.ts`

**Interfaces:**
- Consumes: linhas de `partner_subscriptions`, `partner_plans`, `partners` e `payment_events`.
- Produces:
  - `sumPartnerSubscriptionRevenue(events: PaymentEventRow[]): PartnerRevenueSummary`
  - `buildOwnerFinance(input: OwnerFinanceInput): OwnerFinance`

```ts
export interface OwnerFinanceInput {
  period: string;
  subscriptions: Array<{
    id: string;
    partner_id: string;
    plan_id: string;
    status: string;
    current_period_end: string | null;
  }>;
  plans: Array<{ id: string; name: string; price_monthly: number }>;
  partners: Array<{ id: string; full_name: string }>;
  events: PaymentEventRow[];
}
```

- [x] **Step 1: Write the failing tests**

```ts
import { expect, test } from "@playwright/test";
import { sumPartnerSubscriptionRevenue } from "../../src/lib/owner-finance";

test("líquido considera aprovado menos estorno menos chargeback", () => {
  const result = sumPartnerSubscriptionRevenue([
    { target_type: "partner_subscription", target_id: "sub-1", event_type: "approved", amount: 49.99, occurred_at: "2026-12-01T00:00:00Z" },
    { target_type: "partner_subscription", target_id: "sub-1", event_type: "approved", amount: 49.99, occurred_at: "2026-12-02T00:00:00Z" },
    { target_type: "partner_subscription", target_id: "sub-1", event_type: "refunded", amount: 49.99, occurred_at: "2026-12-03T00:00:00Z" },
    { target_type: "partner_subscription", target_id: "sub-1", event_type: "chargeback", amount: 49.99, occurred_at: "2026-12-03T00:00:00Z" },
  ]);
  expect(result.approved).toBeCloseTo(99.98, 2);
  expect(result.refunded).toBeCloseTo(49.99, 2);
  expect(result.chargeback).toBeCloseTo(49.99, 2);
  expect(result.net).toBeCloseTo(0, 2);
});

test("eventos de outros alvos são ignorados pelo resumo da assinatura", () => {
  const result = sumPartnerSubscriptionRevenue([
    { event_type: "approved", amount: 100, target_type: "order", target_id: "order-1", occurred_at: "2026-12-01T00:00:00Z" },
  ]);
  expect(result.net).toBe(0);
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/owner-finance.spec.ts`
Expected: FAIL because function does not exist.

- [x] **Step 3: Implement finance helpers**

In `src/lib/owner-finance.ts`, define:

```ts
export interface PaymentEventRow {
  target_type: string;
  target_id: string;
  event_type: "approved" | "refunded" | "chargeback";
  amount: number;
  occurred_at: string;
}

export interface PartnerRevenueSummary {
  approved: number;
  refunded: number;
  chargeback: number;
  net: number;
}

export interface OwnerFinancePartnerRow {
  partner_id: string;
  partner_name: string;
  plan_name: string;
  monthly_value: number;
  status: string;
  next_period_end: string | null;
  approved: number;
  refunded: number;
  chargeback: number;
  net: number;
}

export interface OwnerFinance {
  period: string;
  totalRevenue: number;
  partnerRows: OwnerFinancePartnerRow[];
}
```

`buildOwnerFinance` must return partner rows containing `partner_id`, `partner_name`, `plan_name`, `monthly_value`, `status`, `next_period_end`, `approved`, `refunded`, `chargeback` and `net`.

- [x] **Step 4: Run test to verify it passes**

Run: `npm run test:unit -- tests/unit/owner-finance.spec.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/lib/owner-finance.ts tests/unit/owner-finance.spec.ts
git commit -m "feat: calcula receita individual por assinatura para o dono"
```

---

### Task 8: APIs do Painel

**Files:**
- Create: `app/api/admin/owner/overview/route.ts`
- Create: `app/api/admin/owner/finance/route.ts`
- Create: `app/api/admin/owner/health/route.ts`
- Create: `app/api/admin/owner/events/route.ts`
- Create: `app/api/admin/owner/events/[id]/resolve/route.ts`
- Modify: `src/lib/owner-api.ts`

**Interfaces:**
- Consumes: `requireOwner`, `buildOwnerFinance`, `listSystemEvents`, `resolveSystemEvent`, Sentry/Grafana clients.
- Produces:
  - `GET /api/admin/owner/overview`
  - `GET /api/admin/owner/finance?period=YYYY-MM`
  - `GET /api/admin/owner/health?range=24h`
  - `GET /api/admin/owner/events?status=open&severity=critical&limit=100`
  - `POST /api/admin/owner/events/[id]/resolve`

```ts
export interface OwnerHealth {
  sentry: { available: boolean; retentionDays: 30; issues: SentryIssue[] };
  grafana: { available: boolean; retentionDays: 14; logs: GrafanaLog[] };
}
```

- [x] **Step 1: Create overview route**

`GET /api/admin/owner/overview` must call `requireOwner()` first, then return:

```ts
{
  stats: {
    totalUsers: number;
    totalOrders: number;
    totalPartners: number;
    totalProducts: number;
    totalChats: number;
    pendingChats: number;
  };
  finance: OwnerFinance;
  generatedAt: string;
}
```

- [x] **Step 2: Create finance route**

`GET /api/admin/owner/finance` must validate `period` as `YYYY-MM`, call `requireOwner()`, query `partner_subscriptions`, `partner_plans`, `partners` and `payment_events`, then return `OwnerFinance`.

- [x] **Step 3: Create health route**

`GET /api/admin/owner/health` must call `requireOwner()` and return:

```ts
{
  sentry: { available: boolean; retentionDays: 30; issues: SentryIssue[] };
  grafana: { available: boolean; retentionDays: 14; logs: GrafanaLog[] };
}
```

External failures must set `available: false` and return HTTP 200.

- [x] **Step 4: Create events routes**

`GET /api/admin/owner/events` must call `requireOwner()` and return normalized local events.

`POST /api/admin/owner/events/[id]/resolve` must call `requireOwner()`, validate UUID, resolve the event and return `{ id, status: "resolved" }`.

- [x] **Step 5: Add route-level tests**

Create `tests/unit/owner-api-contract.spec.ts` with pure response-shape assertions for `OwnerFinance`, `OwnerHealth` and `SystemEventRow` using exported TypeScript types and sample fixtures.

- [x] **Step 6: Run verification**

Run: `npm run test:unit -- tests/unit/owner-api-contract.spec.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add app/api/admin/owner src/lib/owner-api.ts tests/unit/owner-api-contract.spec.ts
git commit -m "feat: adiciona APIs owner-only do painel"
```

---

### Task 9: Componentes do Painel

**Files:**
- Create: `src/components/admin/owner/OwnerOverviewCards.tsx`
- Create: `src/components/admin/owner/OwnerFinancePanel.tsx`
- Create: `src/components/admin/owner/OwnerEventsPanel.tsx`
- Create: `src/components/admin/owner/OwnerIntegrationsPanel.tsx`
- Create: `src/hooks/useOwnerPainel.ts`
- Modify: `app/private/painel/page.tsx`

**Interfaces:**
- Consumes: respostas das APIs do Task 8.
- Produces:
  - `useOwnerPainel(): { loading, error, data, refresh }`
  - `OwnerOverviewCards({ stats }: { stats: OwnerStats })`
  - `OwnerFinancePanel({ finance, onRefresh }: { finance: OwnerFinance; onRefresh: () => void })`
  - `OwnerEventsPanel({ events, onResolve }: { events: SystemEventRow[]; onResolve: (id: string) => void })`
  - `OwnerIntegrationsPanel({ health }: { health: OwnerHealth })`

- [x] **Step 1: Create `useOwnerPainel`**

Fetch overview, finance, health and events in parallel. Preserve partial data when one request fails and expose `refresh()`.

- [x] **Step 2: Create overview cards**

Render user, order, partner, product, chat and pending-chat counts using the existing dark card style.

- [x] **Step 3: Create finance panel**

Render total revenue, partner rows, plan, monthly value, payment status and net revenue. Add a period selector for the current month and previous month.

- [x] **Step 4: Create events panel**

Render severity, source, route, date and context summary. Include filters for status and severity and a **Marcar como resolvido** button.

- [x] **Step 5: Create integrations panel**

Render Sentry and Grafana availability, retention labels and recent issues/logs. If unavailable, show a non-blocking warning.

- [x] **Step 6: Update Painel page**

Replace the existing stats-only page with the four panels while keeping the existing push test section. Remove the client-side email authorization and use `is_owner` only for UI visibility; all data comes from owner-only APIs.

- [x] **Step 7: Run verification**

Run: `npm run typecheck`
Expected: PASS.

Run: `npm run lint`
Expected: PASS.

Run: `npm run test:unit`
Expected: PASS.

- [x] **Step 8: Commit**

```bash
git add src/components/admin/owner src/hooks/useOwnerPainel.ts app/private/painel/page.tsx
git commit -m "feat: transforma o painel na central do proprietário"
```

---

### Task 10: Ocultar valores individuais de administradores

**Files:**
- Modify: `app/private/layout.tsx`
- Modify: `app/private/parceiros/[id]/page.tsx`
- Test: `tests/unit/owner-plan-view.spec.ts`
- Create: `src/lib/owner-plan-view.ts`

**Interfaces:**
- Consumes: RPC `is_owner`.
- Produces:
  - `getPlanValueVisibility(isOwner: boolean): "visible" | "restricted"`
  - `renderPlanValue(isOwner: boolean, value: number): string`

- [x] **Step 1: Write the failing tests**

```ts
import { expect, test } from "@playwright/test";
import { getPlanValueVisibility, renderPlanValue } from "../../src/lib/owner-plan-view";

test("administrador comum não vê valor individual", () => {
  expect(getPlanValueVisibility(false)).toBe("restricted");
  expect(renderPlanValue(false, 49.99)).toBe("Valor restrito");
});

test("proprietário vê valor formatado", () => {
  expect(getPlanValueVisibility(true)).toBe("visible");
  expect(renderPlanValue(true, 49.99)).toBe("R$ 49,99");
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/owner-plan-view.spec.ts`
Expected: FAIL.

- [x] **Step 3: Implement view helpers**

Create `src/lib/owner-plan-view.ts` with the two exported functions.

- [x] **Step 4: Update partner detail page**

In `app/private/parceiros/[id]/page.tsx`:

- Fetch `is_owner` through Supabase RPC after authentication.
- Pass `isOwner` into `PlanoTab`.
- Keep plan name, features, current plan and activation buttons visible for all admins.
- Render `Valor restrito` instead of `price_monthly` or `promo_price` when `isOwner` is false.

- [x] **Step 5: Update private layout navigation**

In `app/private/layout.tsx`, replace the email-only visibility check for the Painel link with the `is_owner` RPC result. Keep the navigation hidden for non-owners, but rely on APIs for security.

- [x] **Step 6: Run verification**

Run: `npm run test:unit -- tests/unit/owner-plan-view.spec.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add src/lib/owner-plan-view.ts tests/unit/owner-plan-view.spec.ts app/private/layout.tsx "app/private/parceiros/[id]/page.tsx"
git commit -m "fix: oculta valores individuais de planos para administradores"
```

---

### Task 11: Captura de erros nos fluxos críticos

**Files:**
- Modify: `app/api/mercadopago/webhook/route.ts`
- Modify: `app/api/cron/billing-daily/route.ts`
- Modify: `app/api/partner/plans/subscribe/route.ts`
- Modify: `app/api/notifications/push-test-admins/route.ts`
- Modify: `app/api/admin/payments/refund/route.ts`
- Test: `tests/unit/system-event-capture.spec.ts`

**Interfaces:**
- Consumes: `recordSystemEvent` e `sanitizeSystemEvent`.
- Produces: eventos registrados para webhook, cron, assinatura, push e reembolso.

- [x] **Step 1: Write the failing tests**

Test a pure event factory:

```ts
import { expect, test } from "@playwright/test";
import { createOperationalEvent } from "../../src/lib/system-events";

test("cria evento com origem, severidade e rota", () => {
  const event = createOperationalEvent({
    source: "webhook",
    route: "/api/mercadopago/webhook",
    error: new Error("timeout"),
  });
  expect(event.source).toBe("webhook");
  expect(event.severity).toBe("error");
  expect(event.route).toBe("/api/mercadopago/webhook");
  expect(event.message).toContain("timeout");
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/system-event-capture.spec.ts`
Expected: FAIL.

- [x] **Step 3: Implement `createOperationalEvent`**

Add the factory to `src/lib/system-events.ts`. It must sanitize the error message and never include stack traces containing environment values.

- [x] **Step 4: Instrument critical routes**

In each listed route, record an event in the catch/error path with the appropriate `source`, `route` and `severity`, and call `Sentry.captureException` when `SENTRY_DSN` is configured. Recording must be best-effort and must not change the existing HTTP response.

- [x] **Step 5: Run verification**

Run: `npm run test:unit -- tests/unit/system-event-capture.spec.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS.

- [x] **Step 6: Commit**

```bash
git add src/lib/system-events.ts app/api/mercadopago/webhook/route.ts app/api/cron/billing-daily/route.ts app/api/partner/plans/subscribe/route.ts app/api/notifications/push-test-admins/route.ts app/api/admin/payments/refund/route.ts tests/unit/system-event-capture.spec.ts
git commit -m "feat: registra erros dos fluxos críticos no painel"
```

---

### Task 12: Alertas push e configuração de email

**Files:**
- Create: `src/lib/observability/alerts.ts`
- Modify: `app/api/admin/owner/events/[id]/resolve/route.ts` or create `app/api/admin/owner/alerts/test/route.ts`
- Test: `tests/unit/owner-alerts.spec.ts`
- Create: `docs/observability-setup.md`

**Interfaces:**
- Consumes: `sendPushToUsers` e `pushTemplates.admin_alert`.
- Produces:
  - `sendOwnerPushAlert(input: OwnerAlertInput): Promise<number>`
  - Documento de configuração para regras de email no Sentry e no Grafana.

- [x] **Step 1: Write the failing tests**

```ts
import { expect, test } from "@playwright/test";
import { buildOwnerAlertPayload } from "../../src/lib/observability/alerts";

test("payload de alerta não inclui segredos", () => {
  const payload = buildOwnerAlertPayload({
    title: "Webhook falhou",
    message: "Mercado Pago devolveu 500",
    severity: "critical",
    url: "/private/painel",
    context: { authorization: "Bearer abc" },
  });
  expect(payload.title).toBe("Webhook falhou");
  expect(JSON.stringify(payload)).not.toContain("Bearer abc");
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- tests/unit/owner-alerts.spec.ts`
Expected: FAIL.

- [x] **Step 3: Implement push alert helper**

In `src/lib/observability/alerts.ts`, export `buildOwnerAlertPayload` and `sendOwnerPushAlert`. Send only to users with `user_roles.role = 'owner'`, using the existing `sendPushToUsers`.

- [x] **Step 4: Add owner alert test endpoint**

Create an owner-only endpoint that sends a test push using `requireOwner()` and returns the number of devices reached.

- [x] **Step 5: Document email alerts**

Create `docs/observability-setup.md` with exact manual steps for:

- creating a Sentry alert rule that emails the owner;
- creating a Grafana alert contact point that emails the owner;
- configuring the free-tier retention expectations;
- keeping credentials in environment variables.

- [x] **Step 6: Run verification**

Run: `npm run test:unit -- tests/unit/owner-alerts.spec.ts`
Expected: PASS.

Run: `npm run typecheck`
Expected: PASS.

- [x] **Step 7: Commit**

```bash
git add src/lib/observability/alerts.ts app/api/admin/owner/alerts docs/observability-setup.md tests/unit/owner-alerts.spec.ts
git commit -m "feat: adiciona alertas push e guia de email para o proprietário"
```

---

### Task 13: Verificação final

**Files:**
- No new production files.

**Interfaces:**
- Consumes: todos os tasks anteriores.
- Produz: evidência de que o plano foi executado.

- [x] **Step 1: Run full unit suite**

Run: `npm run test:unit`
Expected: PASS.

- [x] **Step 2: Run typecheck and lint**

Run: `npm run typecheck`
Expected: PASS.

Run: `npm run lint`
Expected: PASS.

- [x] **Step 3: Run build with fictitious environment**

Run: `NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=test npm run build`
Expected: PASS.

- [ ] **Step 4: Manual security smoke test** — pendente: exige as migrations aplicadas e duas contas reais (owner e admin).

Verify with two sessions:

1. Owner session opens `/private/painel` and sees finance and values.
2. Admin session opens `/private/painel` and receives restricted state.
3. Admin session opens `/private/parceiros/[id]` and can activate plans but sees `Valor restrito`.
4. Admin session calls `/api/admin/owner/finance` directly and receives HTTP 403.

- [x] **Step 5: Commit final documentation changes**

```bash
git status --short
git add docs/superpowers/plans/2026-12-03-painel-dono.md
git commit -m "docs: registra plano da central do proprietário"
```

Do not use `git add -A`: the repository may contain unrelated uncommitted work.
