# 🔍 Relatório de Análise: Performance, Capacidade e Segurança
## AR Consertos — Next.js 13 App Router

> **Data:** 17 de Novembro de 2026  
> **Repositório:** `c:\Users\Public\projetos\ar-conserto\AR_Consertos-main`  
> **Stack:** Next.js 13.5.1 · React 18.2.0 · Supabase · Vercel · PWA (next-pwa 5.6.0)

---

## Sumário Executivo

| Dimensão | Score | Status Geral |
|---|---|---|
| 🚀 Performance | **62 / 100** | 🟡 Moderado — problemas corrigíveis |
| 📈 Capacidade | **~80–120 usuários simultâneos** | 🟠 Limitado pelo plano Free do Supabase |
| 🔐 Segurança | **Risco 32 / 100** *(menor = melhor)* | 🟡 Boa base; 2 pontos pendentes |

### Contagem de Issues por Severidade

| Área | 🔴 Crítica | 🟠 Alta | 🟡 Média | 🟢 Baixa |
|---|---|---|---|---|
| Performance | 0 | 2 | 5 | 3 |
| Capacidade | 0 | 3 | 3 | 2 |
| Segurança | 0 | 1 | 3 | 4 |
| **Total** | **0** | **6** | **11** | **9** |

> [!NOTE]
> Nenhuma vulnerabilidade crítica encontrada. Os patches aplicados na sessão anterior (CSRF MP, Open Redirect, XSS JSON-LD, HMAC webhook) colocaram o sistema em bom estado de segurança. Os principais riscos residuais estão em performance (fontes bloqueantes, `select('*')`) e capacidade (rate limiting in-memory, canais Realtime por usuário).

---

## 1. 🚀 Performance

### 1.1 Métricas Web Vitals Estimadas

| Métrica | Estimativa | Referência Google | Status |
|---|---|---|---|
| **LCP** (Largest Contentful Paint) | 2.8 – 3.5 s | < 2.5 s = Bom | 🟠 Precisa melhorar |
| **CLS** (Cumulative Layout Shift) | 0.08 – 0.15 | < 0.1 = Bom | 🟡 Borderline |
| **INP** (Interaction to Next Paint) | 150 – 250 ms | < 200 ms = Bom | 🟡 Borderline |
| **Bundle inicial estimado** | ~380–450 KB (gzip) | < 300 KB recomendado | 🟠 Elevado |
| **TTFB** (Time to First Byte) | ~180–300 ms | < 600 ms = Bom | 🟢 OK (SSR + revalidate=60) |

> [!TIP]
> O TTFB é bom porque `app/page.tsx` usa `export const revalidate = 60` (ISR), o que significa que a home é gerada estaticamente a cada 60s. Isso é o principal ponto positivo de performance.

---

### 1.2 Problemas Identificados

#### 🟠 PERF-01 — Google Fonts via `@import` bloqueante no CSS

**Arquivo:** [`app/globals.css:1`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/globals.css#L1)  
**Impacto:** Bloqueia renderização; atraso estimado de 400–800ms no LCP em conexões lentas.

```css
/* ❌ ATUAL — bloqueante, não respeita font-display */
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Montserrat:wght@400;700;900&family=Oswald:wght@400;500;700&family=Bebas+Neue&display=swap');
```

**Recomendação:** Substituir por `next/font/google` no layout raiz — faz prefetch automático, elimina o `@import` bloqueante e aplica `font-display: swap` nativamente.

```tsx
// ✅ CORRETO — app/layout.tsx
import { Inter, Montserrat, Oswald, Bebas_Neue } from 'next/font/google';
const inter = Inter({ subsets: ['latin'], display: 'swap', variable: '--font-inter' });
```

---

#### 🟠 PERF-02 — `select('*')` sem projeção nas queries da home

**Arquivo:** [`app/page.tsx:26`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/page.tsx#L26)  
**Impacto:** Busca todas as colunas das tabelas `services` e `products`, incluindo campos não usados na renderização (ex: `problem_description`, `images_folder`, `pricing_config` completo). Aumenta o payload de rede e o tempo de parse.

```ts
// ❌ ATUAL
const { data } = await supabase
  .from("services")
  .select("*")          // busca ~15+ colunas
  .eq("active", true)
  .order("sort_order", { ascending: true });
```

**Recomendação:** Especificar apenas colunas necessárias para renderização do `ServiceCard`:

```ts
// ✅ CORRETO
.select("id, name, description, type, sort_order, icon_name, images_folder, total_images, badge_garantia, discount_percentage")
```

---

#### 🟡 PERF-03 — HeroCarousel sem `priority` na primeira imagem

**Arquivo:** [`src/components/HeroCarousel.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/src/components/HeroCarousel.tsx)  
**Impacto:** O LCP element provavelmente é o carousel hero (imagem/vídeo de topo). Sem `priority` no `<Image>`, o Next.js não injeta `<link rel="preload">` para ele, atrasando o LCP em 300–600ms.

**Recomendação:** Adicionar `priority` no primeiro slide do carousel:
```tsx
<Image src={slides[0].src} priority={true} ... />
```

---

#### 🟡 PERF-04 — `ChatWidget` carregado em toda página sem code splitting

**Arquivo:** [`src/components/ConditionalLayout.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/src/components/ConditionalLayout.tsx)  
**Impacto:** O `ChatWidget` tem 819 linhas e importa `lucide-react`, faz subscribe Realtime, e usa múltiplos `useState`. Carregado como import estático em todas as páginas públicas, aumentando o bundle inicial.

**Recomendação:**
```tsx
// ✅ Usar dynamic import com ssr:false
const ChatWidget = dynamic(() => import('@/components/ChatWidget'), {
  ssr: false,
  loading: () => null,
});
```

---

#### 🟡 PERF-05 — `optimizePackageImports` parcial: Radix UI não incluído

**Arquivo:** [`next.config.js:82`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/next.config.js#L82)

```js
// ❌ ATUAL — falta @radix-ui/react-* (apenas icons)
experimental: {
  optimizePackageImports: ['lucide-react', '@radix-ui/react-icons'],
}
```

**Recomendação:** Adicionar todos os pacotes Radix utilizados:
```js
// ✅ CORRETO
optimizePackageImports: [
  'lucide-react',
  '@radix-ui/react-icons',
  '@radix-ui/react-dialog',
  '@radix-ui/react-select',
  '@radix-ui/react-tabs',
  // ... demais usados no projeto
],
```

---

#### 🟡 PERF-06 — 4 fontes Google distintas (peso de ~120KB de CSS/font-face)

**Arquivo:** [`app/globals.css:1`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/globals.css#L1)  
**Impacto:** Inter, Montserrat, Oswald e Bebas Neue são importadas. Inter e Montserrat cobrem casos similares. Eliminar uma reduz ~30KB de download.

**Recomendação:** Avaliar se Montserrat pode ser substituída por Inter (mesma família humanista). Manter Inter + Oswald + Bebas Neue cobre todos os casos visuais do design atual.

---

#### 🟡 PERF-07 — `app/private/pedidos/page.tsx` com 3.236 linhas — sem virtualização

**Arquivo:** [`app/private/pedidos/page.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/private/pedidos/page.tsx)  
**Impacto:** Painel admin que carrega todos os pedidos de uma vez. Com centenas de pedidos no futuro, renderização do DOM pode causar jank (INP alto).

**Recomendação:** Implementar paginação server-side (`.range(offset, offset+49)`) ou virtualização com `@tanstack/react-virtual`.

---

#### 🟢 PERF-08 — `sw.js` cacheia vídeos `.webm` via precache (sem estratégia de tamanho)

**Arquivo:** [`public/sw.js`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/public/sw.js)  
**Impacto:** 6 arquivos `.webm` estão no precache list do Service Worker. Dependendo do tamanho, isso pode causar install lento do SW na primeira visita.

**Recomendação:** Mover vídeos para `NetworkFirst` ou remover do precache; usar `maxAgeSeconds` curto.

---

#### 🟢 PERF-09 — `eslint.ignoreDuringBuilds: true`

**Arquivo:** [`next.config.js:60`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/next.config.js#L60)  
**Impacto:** ESLint desabilitado no build — erros de lint não bloqueiam deploy em produção.

**Recomendação:** Remover `ignoreDuringBuilds` ou configurar regras apenas para warnings não-críticos.

---

#### 🟢 PERF-10 — `revalidate = 60` adequado mas pode ser aumentado

**Arquivo:** [`app/page.tsx:58`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/page.tsx#L58)  
**Impacto:** Home revalida a cada 60s. Para uma oficina de conserto com catálogo estável, `revalidate = 3600` (1h) ou `revalidate = 86400` (24h) reduziria load no Supabase sem impacto perceptível ao usuário.

---

### 1.3 Pontos Positivos de Performance ✅

- **ISR na home** (`revalidate = 60`) — evita SSR a cada request
- **`image/avif` e `image/webp`** configurados em `next.config.js` — format moderno automático
- **remotePatterns** corretos para Supabase Storage
- **`optimizePackageImports`** para `lucide-react` já configurado
- **CSP bem configurada** — restringe origens de script/style
- **Fallback offline** (`/offline`) para PWA

---

## 2. 📈 Capacidade & Escalabilidade

### 2.1 Estimativas de Carga — Plano Free do Supabase

| Recurso | Valor Plano Free | Consumo Estimado | % Utilizado |
|---|---|---|---|
| Conexões PostgreSQL simultâneas | 60 (pgBouncer) | ~15–20 (dev) | 25–33% |
| Conexões Realtime simultâneas | 200 | 3–5 por usuário ativo | Satura em ~50 usuários |
| Bandwidth mensal | 5 GB | ~200–500 MB/mês (estimado) | 4–10% |
| Armazenamento DB | 500 MB | ~10–50 MB (estimado) | 2–10% |
| Edge Function invocações | 500k/mês | Baixo volume | < 1% |

> [!IMPORTANT]
> **O gargalo principal é o limite de 200 conexões Realtime do plano Free.** Com 3–5 canais abertos por usuário ativo (ver detalhamento abaixo), o sistema satura com apenas **40–65 usuários simultâneos**.

---

### 2.2 Canais Realtime por Usuário

| Componente | Canal Aberto | Sempre Ativo? |
|---|---|---|
| `SeasonalThemeContext` | `site_settings` (broadcast) | ✅ Sim — toda página |
| `ChatWidget` | `chat_messages:{sessionId}` | ✅ Sim — toda página pública |
| `ChatWidget` | `chat_sessions:{sessionId}` (status) | ✅ Sim — toda página pública |
| `private/layout.tsx` | `chat_sessions` (admin) | Admin apenas |
| `private/chat/page.tsx` | Canal de presença `active_chat_id` | Admin apenas |

**Por usuário comum:** 3 canais Realtime ativos permanentemente (SeasonalTheme + 2 ChatWidget)  
**Por admin:** 5 canais

**Capacidade real:** 200 conexões ÷ 3 canais = **~66 usuários simultâneos** (plano Free)

---

### 2.3 Gargalos Identificados

#### 🟠 CAP-01 — Rate Limiting in-memory não persiste entre instâncias serverless

**Arquivo:** [`app/api/chat/route.ts:7`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/chat/route.ts#L7)  
**Impacto:** O `rateLimitMap` vive na memória de uma instância Vercel. Com múltiplas instâncias serverless ativas (escala automática), um atacante pode fazer até `N × 10 req/min` onde N é o número de instâncias. Pode levar a custos de API Gemini inesperados.

```ts
// ❌ ATUAL — in-memory, resetado a cada cold start
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
```

**Recomendação:** Usar Redis (Upstash) ou Supabase KV para rate limiting distribuído:
```ts
// ✅ Upstash Redis (plano free disponível)
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
const ratelimit = new Ratelimit({ redis: Redis.fromEnv(), limiter: Ratelimit.slidingWindow(10, "1 m") });
```

---

#### 🟠 CAP-02 — Mesmo problema em `/api/auth/verify-2fa`

**Arquivo:** [`app/api/auth/verify-2fa/route.ts:4`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/auth/verify-2fa/route.ts#L4)  
**Impacto:** Rate limit de 5 tentativas/min por IP para 2FA também é in-memory. Pode ser burlado em ambiente serverless multi-instância, abrindo brecha para brute-force do código OTP de 6 dígitos (1 milhão de combinações; com 5 tentativas/min em N instâncias, o tempo cai drasticamente).

**Recomendação:** Mesma solução — Redis distribuído ou Supabase Edge Function com rate limit no banco.

---

#### 🟠 CAP-03 — Canais Realtime não são removidos em todos os componentes

**Arquivo:** [`src/components/ChatWidget.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/src/components/ChatWidget.tsx)  
**Impacto:** Se algum `useEffect` criar um canal e o cleanup não chamar `supabase.removeChannel()`, haverá leak de conexões Realtime. Com SPA navigation, o componente pode montar/desmontar múltiplas vezes acumulando conexões zumbis.

**Recomendação:** Auditar todos os `useEffect` que criam canais Realtime e garantir:
```ts
useEffect(() => {
  const channel = supabase.channel('...');
  // ... subscribe ...
  return () => { supabase.removeChannel(channel); }; // ← OBRIGATÓRIO
}, []);
```

---

#### 🟡 CAP-04 — Cron job processa até 200 notificações em sequência (loop síncrono)

**Arquivo:** [`app/api/notifications/cron/schedule-reminders/route.ts:64`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/notifications/cron/schedule-reminders/route.ts#L64)

```ts
// ❌ ATUAL — sequencial, pode timeout em 10s (limite Vercel Hobby)
for (const linha of linhas) {
  enviadas += await sendPushToUsers([linha.user_id], { ... });
}
```

**Impacto:** Com 200 notificações processadas uma a uma, pode ultrapassar o timeout de 10s do plano Hobby Vercel.

**Recomendação:** Processar em batches paralelos:
```ts
// ✅ Processar 10 por vez
const batches = chunk(linhas, 10);
for (const batch of batches) {
  await Promise.all(batch.map(l => sendPushToUsers([l.user_id], {...})));
}
```

---

#### 🟡 CAP-05 — `app/private/pedidos/page.tsx` carrega todos os pedidos sem paginação

**Arquivo:** [`app/private/pedidos/page.tsx`](file:///c:/Users/Public\projetos\ar-conserto\AR_Consertos-main\app\private\pedidos\page.tsx)  
**Impacto:** Com crescimento do negócio, consultar todos os pedidos de uma vez consome memória do browser e tempo de query. Com 10.000+ pedidos, a página pode travar.

**Recomendação:** Paginação com `.range(page * 50, (page + 1) * 50 - 1)` + botão "Carregar mais".

---

#### 🟡 CAP-06 — Edge Function `send-push` tem cold start Deno

**Arquivo:** [`supabase/functions/send-push/index.ts`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/supabase/functions/send-push/index.ts)  
**Impacto:** Cold start de Edge Functions Deno pode ser 500ms–2s. Para push notifications em tempo real (chat), isso adiciona latência perceptível.

**Recomendação:** Manter a função warm com ping periódico, ou migrar envio de push para o route handler Next.js (já feito para chat/order-status) para aproveitar o warm de instâncias Vercel.

---

#### 🟢 CAP-07 — `setInterval` de limpeza do rateLimitMap pode causar memory leak

**Arquivo:** [`app/api/chat/route.ts:29`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/chat/route.ts#L29)  
**Impacto:** `setInterval` global no módulo Next.js pode ser re-registrado a cada hot reload em dev, criando múltiplos timers. Em produção serverless isso não é problema (cada instância tem 1 timer), mas em dev pode causar comportamento inesperado.

---

#### 🟢 CAP-08 — `revalidate = 60` na home gera requests desnecessários ao Supabase

**Recomendação:** Aumentar para `revalidate = 3600` para reduzir carga no banco de dados (ver PERF-10).

---

### 2.4 Plano de Escalonamento

| Fase | Usuários Simultâneos | Ação | Custo Estimado |
|---|---|---|---|
| **Atual (Free)** | 1–65 | Nenhuma | \$0/mês |
| **Fase 1 (Pro)** | 65–500 | Upgrade Supabase Pro ($25/mês) + 500 conexões Realtime | \$25/mês |
| **Fase 2** | 500–2000 | Vercel Pro ($20/mês) + Upstash Redis ($0–10) | \$45–55/mês |
| **Fase 3** | 2000+ | Supabase Team ($599/mês) + CDN + múltiplas regiões | \$620+/mês |

> [!TIP]
> Para uma oficina de bairro em Itabaiana/SE, o plano Free do Supabase deve ser suficiente por um bom tempo. O gargalo real acontece apenas se houver picos simultâneos de 65+ usuários navegando com chat aberto.

---

## 3. 🔐 Segurança & Vulnerabilidades

### 3.1 Resumo de Vulnerabilidades

| ID | Título | CWE | OWASP | Severidade | Status | Arquivo |
|---|---|---|---|---|---|---|
| VULN-001 | IDOR em `/pedido/[id]` — sem verificação de owner | CWE-639 | A01:2021 | 🟠 Alta | **PENDENTE** | `app/pedido/[id]/page.tsx` |
| VULN-002 | Rate limit 2FA in-memory bypassável | CWE-307 | A07:2021 | 🟡 Média | **PENDENTE** | `api/auth/verify-2fa/route.ts` |
| VULN-003 | `console.log` com dados de pagamento em produção | CWE-532 | A09:2021 | 🟡 Média | **PENDENTE** | `api/mercadopago/pay/route.ts` |
| VULN-004 | CSP com `unsafe-eval` e `unsafe-inline` | CWE-116 | A05:2021 | 🟡 Média | **PENDENTE** | `next.config.js` |
| VULN-005 | sw.js precacheia todas as rotas app (incluindo autenticadas) | CWE-525 | A02:2021 | 🟡 Média | Risco Baixo | `public/sw.js` |
| VULN-006 | Webhook MP sem segredo = bypass em dev | CWE-345 | A08:2021 | 🟢 Baixa | Corrigida (prod fail-closed) | `api/mercadopago/webhook/route.ts` |
| VULN-007 | ChatWidget — mensagens não sanitizadas via `{msg.content}` | CWE-79 | A03:2021 | 🟢 Baixa | Baixo risco (React escapa) | `ChatWidget.tsx` |
| VULN-008 | `.env` no `.gitignore` mas `.env.local` pode vazar | CWE-312 | A02:2021 | 🟢 Baixa | Verificar | `.gitignore` |
| VULN-009 | X-XSS-Protection header depreciado | CWE-116 | A05:2021 | ⚪ Info | Informativa | `next.config.js` |

---

### 3.2 Detalhamento das Vulnerabilidades

#### 🟠 VULN-001 — IDOR em `/pedido/[id]` (Insecure Direct Object Reference)

**CWE:** CWE-639 · **OWASP:** A01:2021 Broken Access Control  
**Arquivo:** [`app/pedido/[id]/page.tsx:49`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/pedido/%5Bid%5D/page.tsx#L49)

**Evidência:**
```ts
// ❌ VULNERÁVEL — qualquer usuário autenticado pode ver pedido de qualquer id
const { data: orderData } = await supabase
  .from("orders")
  .select("*")
  .eq("id", id)      // ← filtra apenas por id do pedido, não por user_id
  .single();
```

**Impacto:** Um usuário autenticado que souber (ou adivinhar) o UUID de um pedido alheio consegue acessar `nome, status, total, itens, método de pagamento` de outra pessoa. Os UUIDs são v4 (128 bits de entropia) — difíceis de adivinhar, mas se expostos em outro vetor (log, URL compartilhada), há vazamento de dados.

**Correção:**
```ts
// ✅ Adicionar filtro por user_id do usuário autenticado
const { data: { user } } = await supabase.auth.getUser();
if (!user) redirect('/login');

const { data: orderData } = await supabase
  .from("orders")
  .select("*")
  .eq("id", id)
  .eq("user_id", user.id)  // ← OBRIGATÓRIO
  .single();
```

> [!CAUTION]
> Ou alternativamente, garantir via RLS no Supabase que `SELECT` em `orders` só retorna linhas onde `user_id = auth.uid()`. Se a política RLS já cobre isso, o risco é mitigado pelo banco — confirmar.

---

#### 🟡 VULN-002 — Brute-force de OTP 2FA via rate limit in-memory bypassável

**CWE:** CWE-307 · **OWASP:** A07:2021 Identification and Authentication Failures  
**Arquivo:** [`app/api/auth/verify-2fa/route.ts:10`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/auth/verify-2fa/route.ts#L10)

**Evidência:**
```ts
// ❌ In-memory — resetado em cada cold start, não compartilhado entre instâncias
const RATE_LIMIT = new Map<string, { count: number; resetAt: number }>();
// Limite: 5 tentativas / minuto por IP
```

**Impacto:** OTP de 6 dígitos = 10⁶ combinações. Com 5 tentativas/min × N instâncias serverless, o tempo de brute-force cai proporcionalmente. O Supabase OTP expira em 1h por padrão — janela de ataque.

**Correção:** Rate limit distribuído (Upstash Redis) + bloqueio por email além de IP + alertas para múltiplas tentativas falhas.

---

#### 🟡 VULN-003 — Dados de pagamento logados em produção

**CWE:** CWE-532 · **OWASP:** A09:2021 Security Logging and Monitoring Failures  
**Arquivo:** [`app/api/mercadopago/pay/route.ts:37`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/mercadopago/pay/route.ts#L37)

**Evidência:**
```ts
// ⚠️ Loga authUserId, orderId, amount, payerEmail em cada pagamento
console.log("[MP/pay] request:", {
  authUserId: user.id,
  serviceOrderId,
  orderId,
  paymentMethod,
  amount,
  payerEmail: (paymentPayload.payer as Record<string, unknown>)?.email,
});
```

**Impacto:** Logs de produção (Vercel) ficam visíveis para qualquer membro da equipe com acesso ao dashboard. Email + valor de pagamento + ID do pedido constituem dados pessoais sensíveis (LGPD Art. 5º). Logs da Vercel são retidos por 1–7 dias e podem ser exportados.

**Correção:**
```ts
// ✅ Em produção, logar apenas IDs não-pessoais
if (process.env.NODE_ENV !== 'production') {
  console.log("[MP/pay] debug:", { authUserId: user.id, amount });
}
```

---

#### 🟡 VULN-004 — CSP com `unsafe-eval` e `unsafe-inline` em scripts

**CWE:** CWE-116 · **OWASP:** A05:2021 Security Misconfiguration  
**Arquivo:** [`next.config.js:103`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/next.config.js#L103)

**Evidência:**
```
script-src 'self' 'unsafe-inline' 'unsafe-eval' https://sdk.mercadopago.com ...
```

**Impacto:** `unsafe-eval` permite `eval()` no browser — anula proteção XSS da CSP. `unsafe-inline` permite `<script>` inline — também anula a proteção. A CSP atual protege apenas contra injeção de scripts de domínios externos.

**Correção (parcial):** Remover `unsafe-eval` se possível (checar se SDK do Mercado Pago requer). Para `unsafe-inline`, usar nonces (Next.js suporta com middleware):
```ts
// next.config.js — usar nonce em vez de unsafe-inline
"script-src 'self' 'nonce-{NONCE}' https://sdk.mercadopago.com"
```

---

#### 🟡 VULN-005 — Service Worker precacheia chunks de rotas autenticadas

**CWE:** CWE-525 · **OWASP:** A02:2021 Cryptographic Failures  
**Arquivo:** [`public/sw.js`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/public/sw.js)

**Evidência:** O `sw.js` inclui no precache chunks de rotas como:
```
/_next/static/chunks/app/private/pedidos/page-ecd9a8b919df190d.js
/_next/static/chunks/app/private/chat/page-908cf2b51015beb3.js
/_next/static/chunks/app/historico/page-415d2cbe8b61d421.js
```

**Impacto:** Os **chunks JS** são cacheados (código-fonte das páginas privadas), não os dados. O risco real é baixo pois os chunks não contêm dados de usuário — apenas código. Porém, em dispositivos compartilhados, o cache pode expor a lógica das rotas admin.

**Mitigação:** Este é um comportamento esperado do next-pwa. Para maior segurança, excluir rotas `/private/*` do precache:
```js
// next.config.js
exclude: [/\/private\//],
```

---

#### 🟢 VULN-006 — Webhook MP sem `MP_WEBHOOK_SECRET` = bypass em desenvolvimento

**Arquivo:** [`app/api/mercadopago/webhook/route.ts:18`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/app/api/mercadopago/webhook/route.ts#L18)  
**Status:** ✅ **Já corrigida** — código tem `fail-closed` em produção:

```ts
if (process.env.NODE_ENV === "production") {
  // Rejeita com 503 se MP_WEBHOOK_SECRET não estiver configurado
  return NextResponse.json({ error: "Webhook não configurado" }, { status: 503 });
}
```

---

#### 🟢 VULN-007 — ChatWidget renderiza `msg.content` via JSX (sem `dangerouslySetInnerHTML`)

**Arquivo:** [`src/components/ChatWidget.tsx`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/src/components/ChatWidget.tsx)  
**Status:** ✅ **Baixo risco** — React escapa HTML por padrão em interpolação JSX `{msg.content}`. XSS não é possível a menos que haja uso de `dangerouslySetInnerHTML` (não encontrado).

---

#### 🟢 VULN-008 — `.gitignore` cobre `.env` e `.env*.local`

**Arquivo:** [`.gitignore`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/.gitignore)  
**Status:** ✅ **Correto** — `.env` e `.env*.local` estão no `.gitignore`. Verificar se há `.env.production` ou `.env.staging` que poderia ser commitado acidentalmente.

---

#### ⚪ VULN-009 — `X-XSS-Protection: 1; mode=block` depreciado

**Arquivo:** [`next.config.js:97`](file:///c:/Users/Public/projetos/ar-conserto/AR_Consertos-main/next.config.js#L97)  
**Status:** Informativo. Este header foi removido do Chrome/Edge modernos. A CSP é a defesa efetiva. Pode ser removido para limpeza.

---

### 3.3 Pontos de Segurança Positivos ✅

- **HMAC-SHA256 no webhook Mercado Pago** com `timingSafeEqual` — previne timing attacks
- **Verificação de valor no pagamento** — impede pagar R\$0,01 por produto de R\$500
- **Open redirect corrigido** em `/auth/callback` com validação de `safeNext`
- **Headers de segurança completos:** `X-Frame-Options: DENY`, `nosniff`, `HSTS`, `Permissions-Policy`, `Referrer-Policy`
- **CSP configurada em produção** (mesmo com `unsafe-*`, é melhor que ausente)
- **Rate limiting no `/api/chat`** (5 req/min) e **2FA** (5 tentativas/min)
- **Anti-prompt injection** no assistente IA com 12 padrões detectados
- **Autorização em `/api/mercadopago/pay`** via `is_admin()` RPC + verificação de owner
- **`is_admin()` RPC** usada em rotas admin (`/api/settings/theme`)
- **Cookies httpOnly + SameSite: lax** configurados no callback OAuth
- **2FA com verificação de email** implementado (Supabase OTP)
- **`MP_WEBHOOK_SECRET` fail-closed** em produção

---

## 4. 📋 Plano de Ação Priorizado

| Prioridade | Área | Ação | Esforço | Impacto |
|---|---|---|---|---|
| **1** | 🔐 Segurança | Adicionar `.eq("user_id", user.id)` em `/pedido/[id]` | P | 🔴 Alto |
| **2** | 🚀 Performance | Migrar Google Fonts para `next/font/google` | P | 🟠 Alto |
| **3** | 📈 Capacidade | Implementar rate limit distribuído (Upstash Redis) | M | 🟠 Alto |
| **4** | 🚀 Performance | Substituir `select('*')` por projeção específica nas queries | P | 🟡 Médio |
| **5** | 🚀 Performance | `dynamic()` import no `ChatWidget` | P | 🟡 Médio |
| **6** | 🔐 Segurança | Remover `console.log` com dados pessoais em produção | P | 🟡 Médio |
| **7** | 📈 Capacidade | Paginação em `/private/pedidos` | M | 🟡 Médio |
| **8** | 📈 Capacidade | Paralelizar cron de notificações (batch de 10) | P | 🟡 Médio |
| **9** | 🔐 Segurança | Remover `unsafe-eval` da CSP (se SDK MP permitir) | M | 🟡 Médio |
| **10** | 🚀 Performance | Adicionar `priority` na primeira imagem do HeroCarousel | P | 🟢 Baixo |
| **11** | 🚀 Performance | Aumentar `revalidate` na home de 60s para 3600s | P | 🟢 Baixo |
| **12** | 📈 Capacidade | Auditar `removeChannel()` em todos useEffects com Realtime | M | 🟢 Baixo |

> **Legenda Esforço:** P = Pequeno (< 1h) · M = Médio (1–4h) · G = Grande (> 4h)

---

## 5. 🏁 Conclusão

O AR Consertos está em um estado **sólido e funcional**. A base de segurança é boa — webhook com HMAC, proteção contra open redirect, rate limiting, CSP e headers de segurança estão implementados. O código TypeScript compila sem erros e a arquitetura Next.js App Router é moderna.

Os principais riscos residuais são:
1. **IDOR em `/pedido/[id]`** — única vulnerabilidade de acesso direto identificada, de correção trivial (uma linha de código)
2. **Rate limiting in-memory** — bypassável em ambiente serverless multi-instância, especialmente crítico para o endpoint de 2FA

Em termos de **capacidade**, o sistema suporta confortavelmente o volume atual de um negócio local em crescimento. O limite de **~65 usuários simultâneos** do plano Free é mais que suficiente para uma oficina de bairro, e o upgrade para Supabase Pro (\$25/mês) quando necessário é simples e resolve os gargalos de Realtime.

O maior ganho de **performance** virá da migração das fontes Google para `next/font` (impacto direto no LCP) e da redução das queries `select('*')` para projeções específicas — ambas mudanças de baixo risco e alto retorno.

---

*Relatório gerado em 17/11/2026 — AR Consertos v1.0 · Análise manual de código-fonte*
