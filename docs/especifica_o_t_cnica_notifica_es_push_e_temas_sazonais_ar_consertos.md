# Especificação Técnica: AR Consertos (PWA Push & Temas Sazonais)

Este documento reúne todas as instruções, estruturas de banco de dados (Supabase) e códigos necessários para implementar duas frentes principais no projeto **AR Consertos**:
1. **Sistema de Notificações Push (PWA)** para celular (Chat, Pedidos e Painel Admin).
2. **Módulo de Temas Sazonais Dinâmicos** (Black Friday e Natal) gerenciados via painel `/admin`.

---

# PARTE 1: Sistema de Notificações Push (PWA)

Para que o celular receba alertas reais com o app fechado ou em segundo plano, o sistema deve utilizar **Service Workers**, **Web Push API** e **Supabase Edge Functions**.

## 1.1. Banco de Dados (Supabase)
Crie a tabela para armazenar as inscrições (`push_subscriptions`) de cada dispositivo vinculado ao usuário:

```sql
create table public.push_subscriptions (
    id uuid default gen_random_uuid() primary key,
    user_id uuid references auth.users(id) on delete cascade,
    subscription jsonb not null,
    created_at timestamp with time zone default timezone('utc'::text, now()) not null,
    updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- Habilitar RLS (Row Level Security)
alter table public.push_subscriptions enable row level security;

create policy "Usuários podem gerenciar suas próprias inscrições"
    on public.push_subscriptions
    for all
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);
```

## 1.2. Service Worker (`public/sw.js`)
Crie ou atualize o arquivo `public/sw.js` para interceptar os eventos de push e gerenciar o clique na notificação:

```javascript
// public/sw.js

self.addEventListener('push', function (event) {
    if (!event.data) return;

    const data = event.data.json();
    const title = data.title || 'AR Consertos';
    const options = {
        body: data.body || 'Você tem uma nova atualização.',
        icon: data.icon || '/icon-192x192.png',
        badge: data.badge || '/badge-72x72.png',
        data: { url: data.url || '/' },
        vibrate: [200, 100, 200]
    };

    event.waitUntil(
        self.registration.showNotification(title, options)
    );
});

self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
            for (let i = 0; i < clientList.length; i++) {
                let client = clientList[i];
                if (client.url === event.notification.data.url && 'focus' in client) {
                    return client.focus();
                }
            }
            if (clients.openWindow) {
                return clients.openWindow(event.notification.data.url);
            }
        })
    );
});
```

## 1.3. Registro e Permissão no Front-End (`utils/pushNotifications.ts`)
Função para registrar o Service Worker, pedir permissão ao usuário e salvar o token no Supabase:

```typescript
// utils/pushNotifications.ts
const publicVapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!;

function urlBase64ToUint8Array(base64String: string) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
}

export async function registerPushNotification(supabaseClient: any, userId: string) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;

    try {
        const registration = await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;

        const permission = await Notification.requestPermission();
        if (permission !== 'granted') return;

        const subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicVapidKey)
        });

        await supabaseClient
            .from('push_subscriptions')
            .upsert({
                user_id: userId,
                subscription: subscription.toJSON(),
                updated_at: new Date().toISOString()
            }, { onConflict: 'user_id' });
    } catch (err) {
        console.error('Erro ao registrar push:', err);
    }
}
```

## 1.4. Regras de Negócio para os 3 Gatilhos de Notificação

### A. Mensagens de Chat (Somente quando o chat NÃO estiver aberto)
* **Regra:** Evitar notificar o usuário se ele já estiver visualizando aquela conversa ativa.
* **Implementação:**
  1. No front-end, ao entrar na tela do chat (`/chat/[id]`), atualizar um estado de presença (via Supabase Presence ou coluna `active_chat_id` no perfil do usuário) para indicar que aquela conversa está aberta. Ao sair da página ou minimizar o app (`visibilitychange`), limpar esse estado.
  2. No disparo da nova mensagem, verificar se `destinatario.active_chat_id !== mensagem.chat_id`. Apenas se for diferente (ou nulo), invocar a Edge Function `send-push`.

### B. Atualizações de Pedidos (Apenas Status Críticos)
* **Regra:** Notificar o cliente apenas nas mudanças de status mais relevantes (ex: `orcamento_enviado`, `aprovado`, `em_manutencao`, `pronto_para_retirada`, `concluido`, `cancelado`).
* **Trigger SQL no Supabase:**

```sql
create or replace function notify_order_status_change()
returns trigger as $$
begin
    if NEW.status in ('orcamento_enviado', 'em_manutencao', 'pronto_para_retirada', 'cancelado') 
       and (OLD.status is distinct from NEW.status) then
        perform
            net.http_post(
                url := 'https://SEU-PROJETO.supabase.co/functions/v1/send-push',
                headers := jsonb_build_object(
                    'Content-Type', 'application/json',
                    'Authorization', 'Bearer ' || current_setting('request.jwt.claim.role', true)
                ),
                body := jsonb_build_object(
                    'user_id', NEW.customer_id,
                    'title', 'Atualização no Pedido #' || NEW.id,
                    'body', 'O status do seu serviço mudou para: ' || upper(NEW.status),
                    'url', '/pedidos/' || NEW.id
                )
            );
    end if;
    return NEW;
end;
$$ language plpgsql security definer;

create trigger tr_order_status_changed
    after update on public.orders
    for each row
    execute function notify_order_status_change();
```

### C. Notificações do Painel Administrativo (Extensão para o Celular)
* **Regra:** Aproveitar o sistema de notificações já existente no painel `/admin` e espelhar esses alertas para o celular do(s) administrador(es).
* **Implementação:** Sempre que uma nova notificação interna for gravada na tabela de notificações do admin (ex: novo pedido de orçamento, nova mensagem de cliente), disparar uma chamada para a Edge Function `send-push` passando o `user_id` do(s) administrador(es).

## 1.5. Edge Function de Disparo (`supabase/functions/send-push/index.ts`)

```typescript
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import webpush from "npm:web-push"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2"

webpush.setVapidDetails(
  'mailto:contato@arconsertos.com.br',
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!
)

serve(async (req) => {
  const { user_id, title, body, url } = await req.json()
  
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  const { data: subData, error } = await supabase
    .from('push_subscriptions')
    .select('subscription')
    .eq('user_id', user_id)
    .single()

  if (error || !subData) {
    return new Response(JSON.stringify({ error: 'Inscrição não encontrada' }), { status: 404 })
  }

  try {
    await webpush.sendNotification(
      subData.subscription,
      JSON.stringify({ title, body, url })
    )
    return new Response(JSON.stringify({ success: true }), { status: 200 })
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 })
  }
})
```

---

# PARTE 2: Módulo de Temas Sazonais (Black Friday & Natal)

Estrutura para permitir que o **AR Consertos** alterne visualmente entre o tema padrão, Black Friday e Natal diretamente pelo painel `/admin`, sem precisar alterar código-fonte.

## 2.1. Diretrizes Visuais por Tema

### Tema: Black Friday (Novembro)
* **Paleta de Cores:** Fundo escuro (`#0f172a` / `#111827`) com detalhes vibrantes em Neônio (Roxo `#9333ea`, Verde Limão `#84cc16` ou Amarelo Ouro `#eab308`) para chamadas de urgência.
* **Gatilhos:** Banners no topo e selos flutuantes nos cards de serviço (ex: *"Super Revisão de Fim de Ano com Desconto Especial"* ou *"Diagnóstico Grátis na Black Friday"*).
* **Foco Comercial:** Destacar serviços preventivos de alto valor (limpeza química de ar-condicionado, revisão de geladeiras para o verão).

### Tema: Natal (Dezembro)
* **Paleta de Cores:** Toques sutis e elegantes de vermelho escuro (`#991b1b`), verde pinheiro (`#166534`) e detalhes em dourado (`#d97706`), mantendo a sobriedade técnica e profissional da marca.
* **Mensagem de Boas-Vindas:** Banner acolhedor no topo (ex: *"Sua casa pronta para as festas! Evite imprevistos com seus eletrodomésticos no Natal."*).
* **Aviso de Expediente:** Exibir claramente horários especiais de atendimento ou recesso de fim de ano.

## 2.2. Banco de Dados (Supabase)
Crie a tabela `site_settings` para armazenar a configuração global ativa:

```sql
create table public.site_settings (
  id serial primary key,
  active_theme text default 'default' check (active_theme in ('default', 'black_friday', 'christmas')),
  banner_enabled boolean default false,
  banner_text text,
  banner_bg_color text default '#9333ea',
  discount_badge_text text,
  holiday_notice text,
  updated_at timestamp with time zone default timezone('utc'::text, now())
);

-- Inserir registro inicial padrão
insert into public.site_settings (id, active_theme, banner_enabled, banner_text, discount_badge_text)
values (1, 'default', false, '', '');

-- Políticas de acesso (Leitura pública, escrita apenas para admins)
alter table public.site_settings enable row level security;

create policy "Leitura pública das configurações do site"
    on public.site_settings for select using (true);

create policy "Apenas admins podem atualizar configurações"
    on public.site_settings for update using (
        exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
    );
```

## 2.3. Injeção Dinâmica no Front-End (Next.js)
No layout público (`app/(public)/layout.tsx`), busque as configurações do Supabase e aplique as classes CSS e banners condicionalmente:

```tsx
// app/(public)/layout.tsx
import { createClient } from '@/utils/supabase/server';

async function getThemeSettings() {
  const supabase = createClient();
  const { data } = await supabase.from('site_settings').select('*').eq('id', 1).single();
  return data;
}

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const settings = await getThemeSettings();

  const themeClass =
    settings?.active_theme === 'black_friday'
      ? 'theme-black-friday bg-slate-950 text-white'
      : settings?.active_theme === 'christmas'
      ? 'theme-christmas'
      : '';

  return (
    <div className={`min-h-screen transition-colors duration-300 ${themeClass}`}>
      {/* Banner Promocional / Informativo do Topo */}
      {settings?.banner_enabled && settings?.banner_text && (
        <div
          style={{ backgroundColor: settings.banner_bg_color || '#9333ea' }}
          className="text-white text-center py-2.5 px-4 text-sm font-semibold tracking-wide shadow-md"
        >
          {settings.banner_text}
        </div>
      )}

      {/* Aviso de Expediente / Recesso (Opcional, ideal para Natal/Fim de Ano) */}
      {settings?.holiday_notice && (
        <div className="bg-amber-100 border-b border-amber-300 text-amber-900 text-center py-1.5 px-4 text-xs font-medium">
          {settings.holiday_notice}
        </div>
      )}

      <main>{children}</main>
    </div>
  );
}
```

### Estilização CSS Global (`globals.css`)
Adicione variáveis CSS ou classes utilitárias para adaptar botões, cards e destaques automaticamente quando `theme-black-friday` ou `theme-christmas` estiverem ativos no container pai:

```css
/* globals.css */
.theme-black-friday {
  --accent-primary: #9333ea; /* Roxo Neônio */
  --accent-secondary: #84cc16; /* Verde Limão */
}

.theme-black-friday .service-card {
  background-color: #1e293b;
  border-color: #334155;
}

.theme-christmas {
  --accent-primary: #991b1b; /* Vermelho Escuro */
  --accent-secondary: #166534; /* Verde Pinheiro */
}
```

## 2.4. Interface no Painel Administrativo (`/admin/tema`)
Criar uma nova seção no painel administrativo com os seguintes controles conectados à tabela `site_settings` (registro `id = 1`):

1. **Seletor de Tema Ativo (Radio Group / Cards Visuais):**
   * `Padrão (Normal)`
   * `Black Friday` (Preenche automaticamente sugestões de cores escuras/roxo se o admin desejar)
   * `Natal` (Preenche automaticamente sugestões de vermelho/verde pinheiro)
2. **Switch de Ativação do Banner:**
   * Toggle (`banner_enabled`): *"Exibir banner promocional no topo do site"*.
3. **Campos de Customização:**
   * **Texto do Banner (`banner_text`):** Input de texto para a frase principal do topo.
   * **Cor de Fundo do Banner (`banner_bg_color`):** Color picker (com presets rápidos: Roxo Black Friday `#9333ea`, Vermelho Natal `#991b1b`, Verde Pinheiro `#166534`).
   * **Texto do Selo de Desconto (`discount_badge_text`):** Exibido nos cards de serviços em destaque (ex: *"20% OFF"*, *"Diagnóstico Grátis"*). Se vazio, o selo não aparece.
   * **Aviso de Expediente / Recesso (`holiday_notice`):** Campo opcional para informar horários especiais de fim de ano.
4. **Botão "Salvar Alterações":** Executa um `update` na tabela `site_settings` e chama `revalidatePath('/')` (no Next.js) para refletir a mudança instantaneamente no site público.

---

# STATUS DE IMPLEMENTAÇÃO (CONCLUÍDO)

| Módulo / Requisito | Status | Arquivo(s) de Implementação |
| :--- | :---: | :--- |
| **Banco de Dados: push_subscriptions & site_settings** | Concluído | `supabase/migrations/20261117000001_push_and_seasonal_themes.sql` |
| **Service Worker: Listeners push & notificationclick** | Concluído | `worker/index.ts`, `public/sw.js` |
| **Frontend: Utilitário de Inscrição Push VAPID** | Concluído | `src/utils/pushNotifications.ts`, `src/lib/pushNotifications.ts` |
| **Regra 1A: Chat Push com supressão de presença ativa** | Concluído | `src/lib/notify-server.ts`, `src/components/ChatWidget.tsx`, `app/private/chat/page.tsx` |
| **Regra 1B: Notificação de Mudança de Status do Pedido** | Concluído | `src/lib/notify-server.ts`, `app/api/notifications/order-status/route.ts`, `app/private/pedidos/page.tsx` |
| **Regra 1C: Espelhamento de Alertas do Painel Admin** | Concluído | `components/admin/NotificationsBell.tsx`, `src/lib/notify-server.ts` |
| **Edge Function de Disparo Push (Web Push & VAPID)** | Concluído | `supabase/functions/send-push/index.ts`, `src/lib/push-server.ts` |
| **Painel de Temas Sazonais (`/private/tema` & `/admin/tema`)** | Concluído | `app/private/tema/page.tsx`, `app/admin/tema/page.tsx`, `app/private/layout.tsx` |
| **Injeção do Banner Promocional & Aviso de Recesso** | Concluído | `src/components/SeasonalBanner.tsx`, `src/components/Header.tsx`, `src/components/ConditionalLayout.tsx` |
| **Estilos CSS Globais (.theme-black-friday & .theme-christmas)** | Concluído | `app/globals.css` |
| **Selo Promocional nos Cards de Serviço** | Concluído | `src/components/ServiceCard.tsx` |
| **Validação TypeScript (`tsc --noEmit`)** | Concluído | 0 erros encontrados em todo o projeto |

---

# STATUS DE IMPLEMENTAÇÃO (CONCLUÍDO)

| Módulo / Requisito | Status | Arquivo(s) de Implementação |
| :--- | :---: | :--- |
| **Banco de Dados: push_subscriptions & site_settings** | Concluído | `supabase/migrations/20261117000001_push_and_seasonal_themes.sql` |
| **Service Worker: Listeners push & notificationclick** | Concluído | `worker/index.ts`, `public/sw.js` |
| **Frontend: Utilitário de Inscrição Push VAPID** | Concluído | `src/utils/pushNotifications.ts`, `src/lib/pushNotifications.ts` |
| **Regra 1A: Chat Push com supressão de presença ativa** | Concluído | `src/lib/notify-server.ts`, `src/components/ChatWidget.tsx`, `app/private/chat/page.tsx` |
| **Regra 1B: Notificação de Mudança de Status do Pedido** | Concluído | `src/lib/notify-server.ts`, `app/api/notifications/order-status/route.ts`, `app/private/pedidos/page.tsx` |
| **Regra 1C: Espelhamento de Alertas do Painel Admin** | Concluído | `components/admin/NotificationsBell.tsx`, `src/lib/notify-server.ts` |
| **Edge Function de Disparo Push (Web Push & VAPID)** | Concluído | `supabase/functions/send-push/index.ts`, `src/lib/push-server.ts` |
| **Painel de Temas Sazonais (`/private/tema` & `/admin/tema`)** | Concluído | `app/private/tema/page.tsx`, `app/admin/tema/page.tsx`, `app/private/layout.tsx` |
| **Injeção do Banner Promocional & Aviso de Recesso** | Concluído | `src/components/SeasonalBanner.tsx`, `src/components/Header.tsx`, `src/components/ConditionalLayout.tsx` |
| **Estilos CSS Globais (.theme-black-friday & .theme-christmas)** | Concluído | `app/globals.css` |
| **Selo Promocional nos Cards de Serviço** | Concluído | `src/components/ServiceCard.tsx` |
| **Validação TypeScript (`tsc --noEmit`)** | Concluído | 0 erros encontrados em todo o projeto |
