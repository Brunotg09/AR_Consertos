# Configuração da observabilidade do Painel

A central do proprietário usa **Sentry Cloud** para erros e **Grafana Cloud** para logs e métricas. Não há servidor dedicado: a aplicação continua na Vercel e o estado operacional fica no Supabase.

## Limites dos planos gratuitos

- **Sentry Developer:** 5.000 erros/mês, 1 usuário, retenção de 30 dias.
- **Grafana Cloud Free:** 50 GB de logs/mês, 10.000 métricas, 3 usuários, retenção de 14 dias.

Não configure uma retenção adicional de 60 dias no Supabase. A tabela `system_events` guarda apenas o estado operacional dos eventos exibidos no Painel.

## 1. Variáveis de ambiente

Copie os nomes de `.env.example` para a Vercel e o ambiente local. Nunca use o prefixo `NEXT_PUBLIC_` nas credenciais do Sentry ou do Grafana.

### Sentry

- `SENTRY_DSN`: DSN do projeto.
- `SENTRY_ORG`: slug da organização.
- `SENTRY_PROJECT`: slug do projeto.
- `SENTRY_AUTH_TOKEN`: token para consulta de issues e, opcionalmente, upload de source maps.
- `SENTRY_API_URL`: opcional; o padrão é `https://sentry.io/api/0`.

Sem `SENTRY_DSN`, a captura fica desativada e o Painel continua funcionando.

### Grafana Cloud

- `GRAFANA_CLOUD_URL`: URL da instância, por exemplo `https://sua-instancia.grafana.net`.
- `GRAFANA_CLOUD_OTLP_ENDPOINT`: endpoint OTLP, por exemplo `https://otlp-prod-XXXX.grafana.net/otlp`.
- `GRAFANA_CLOUD_OTLP_USERNAME`: Instance ID usado na autenticação Basic.
- `GRAFANA_CLOUD_OTLP_PASSWORD`: chave de API com permissão para métricas e logs.
- `GRAFANA_CLOUD_LOGS_QUERY`: opcional; o padrão é `{service_name="ar-conserto"}`.

Sem as credenciais completas, os envios viram no-op e o Painel mostra a integração como indisponível.

## 2. Aplicar as migrations

Aplique no Supabase, nesta ordem:

1. `supabase/migrations/20261203000000_owner_role.sql`
2. `supabase/migrations/20261203000001_system_events.sql`

A primeira cria o papel `owner` e a RPC `is_owner()`. O e-mail do proprietário é usado apenas para o bootstrap inicial do papel; depois disso, toda autorização usa o papel no banco.

## 3. Alertas de email no Sentry

No projeto do Sentry:

1. Abra **Alerts → Alert Rules → Create Alert**.
2. Escolha **Issues** e a condição **A new issue is created** (ou **The issue changes state from resolved to unresolved** para regressões).
3. Adicione um filtro para nível `error` ou `fatal`.
4. Em **Actions**, selecione **Send a notification → Issue Owners** ou o e-mail do proprietário.
5. Defina um intervalo de reenvio para evitar excesso de mensagens e salve a regra.

## 4. Alertas de email no Grafana Cloud

Na instância Grafana:

1. Abra **Alerting → Contact points → Add contact point**.
2. Selecione **Email** e informe o e-mail do proprietário.
3. Salve o contact point e associe-o em **Alerting → Notification policies**.
4. Crie uma regra em **Alerting → Alert rules** para erros graves, usando a consulta Loki configurada em `GRAFANA_CLOUD_LOGS_QUERY`.
5. Avalie, por exemplo, um aumento de logs com `event.severity="critical"` em uma janela de 5 minutos.

## 5. Alertas push no Painel

Os alertas push usam as subscriptions já cadastradas em `push_subscriptions`. Somente usuários com `user_roles.role = "owner"` recebem o alerta do proprietário.

Para testar, autentique-se como proprietário e chame:

```http
POST /api/admin/owner/alerts/test
```

A resposta contém `sent`, o número de dispositivos alcançados. Um valor zero pode indicar que o navegador ainda não permitiu notificações ou que as chaves VAPID não estão configuradas.

## 6. Privacidade

Eventos passam por `sanitizeSystemEvent` antes de serem persistidos ou enviados. Não envie tokens, senhas, chaves de API, CPF completo, cartão ou payloads brutos do Mercado Pago. As stacks de erro não são gravadas nos eventos locais.
