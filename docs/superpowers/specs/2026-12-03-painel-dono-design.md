# Design: Central do dono em `/private/painel`

## Objetivo

Transformar `/private/painel` em uma central exclusiva do proprietário para monitorar e corrigir o sistema, acompanhar o financeiro e proteger informações sensíveis.

Os administradores continuam podendo acessar os parceiros, ver seus planos e ativá-los. A receita total, a receita por parceiro, o valor individual de cada assinatura e o histórico financeiro ficam visíveis somente para a conta do proprietário.

## Decisões

- Infraestrutura: **Grafana Cloud + Sentry, nos planos gratuitos**.
- Sem servidor dedicado: **Vercel + Supabase + Sentry Cloud + Grafana Cloud**.
- Retenção disponível: **30 dias para erros do Sentry** e **14 dias para logs e métricas do Grafana**.
- Não será criada uma cópia adicional de 60 dias no Supabase nesta versão.
- Alertas de falhas graves: **push + email**.
- Escopo de gerenciamento: **monitorar e corrigir**. O Painel reúne diagnósticos e atalhos para as ações já existentes; não substitui todas as telas administrativas.
- Os valores dos parceiros não devem aparecer na consulta comum de administradores, nem apenas serem ocultados por CSS.
- A autorização do proprietário deve ser verificada no servidor.

## Arquitetura

### Frontend do Painel

A página de `/private/painel` será uma central com os seguintes módulos:

1. **Visão geral**
   - estado geral do sistema;
   - erros recentes;
   - integrações disponíveis;
   - principais indicadores de negócio.

2. **Saúde do sistema**
   - erros por severidade;
   - origem (frontend, API, webhook, cron, Supabase, Mercado Pago, push);
   - rota ou rotina afetada;
   - data e hora;
   - detalhes técnicos sanitizados;
   - status **pendente** ou **resolvido**.

3. **Financeiro**
   - receita total no período;
   - receita por parceiro;
   - valor individual da assinatura de cada parceiro;
   - pagamentos aprovados, rejeitados, reembolsados e com chargeback;
   - assinaturas ativas, em carência, pausadas, canceladas e expiradas;
   - próximos vencimentos e inadimplência.

4. **Assinaturas dos parceiros**
   - parceiro;
   - plano;
   - valor mensal efetivo;
   - período promocional;
   - vencimento;
   - status;
   - identificador do preapproval do Mercado Pago, quando existir;
   - atalho para administrar o plano.

5. **Integrações**
   - Mercado Pago;
   - webhook;
   - rotina automática de cobrança;
   - notificações push;
   - email;
   - funções administrativas relevantes.

6. **Ações administrativas**
   - testar push;
   - reexecutar rotinas seguras quando disponíveis;
   - reenviar cobranças/webhooks quando houver endpoint próprio;
   - marcar um evento como resolvido;
   - abrir a tela administrativa correspondente para corrigir o problema.

### Observabilidade

- **Sentry**
  - erros de frontend e backend;
  - stack trace;
  - release/versão;
  - usuário afetado de forma anonimizada quando necessário;
  - contexto de rota e operação.

- **Grafana Cloud**
  - logs estruturados;
  - métricas de rotinas automáticas;
  - métricas de APIs;
  - métricas de webhooks;
  - métricas de pagamentos;
  - dashboards;
  - alertas configurados para push e email.

- **Aplicação**
  - envia eventos estruturados com nível, origem, rota, identificador de operação e identificadores de negócio;
  - não envia cartão, token, chave secreta, CPF completo ou dados privados desnecessários.

### Banco de dados

O financeiro e os dados de assinatura continuam sendo lidos do Supabase.

Será criada uma camada owner-only para:

- consultar receita total;
- consultar receita por parceiro;
- consultar valores individuais;
- consultar histórico de cobranças;
- consultar e atualizar o estado de resolução dos eventos locais.

As consultas administrativas comuns não devem retornar esses valores individuais.

## Segurança

### Autorização do proprietário

- Adicionar uma permissão própria de proprietário/owner no servidor.
- A função de API do Painel valida a sessão e a permissão antes de consultar dados.
- Não usar apenas o e-mail no JavaScript como única proteção.
- Os administradores comuns continuam autorizados nas operações de plano já existentes.
- Somente a conta proprietária recebe receita individual, valores individuais e ações financeiras sensíveis.

### Proteção dos dados

- Segredos do Sentry e do Grafana ficam somente no servidor.
- Logs sanitizados.
- A API não devolve chaves nem credenciais.
- A RLS/permisões do banco impedem que administradores comuns consultem valores individuais por bypass da interface.
- Eventos administrativos relevantes ficam registrados com ator, data, tipo e resultado, sem expor segredos.

## Fluxo de dados

1. O aplicativo captura erros e eventos operacionais.
2. Eventos são enviados ao Sentry e/ou Grafana conforme sua natureza.
3. O Painel consulta Sentry/Grafana por APIs próprias, com autorização do proprietário.
4. O Painel consulta o Supabase para dados financeiros e de assinaturas.
5. O Painel exibe os dados com filtros e permite marcar eventos locais como resolvidos.
6. Falhas externas são exibidas como indisponibilidade temporária sem impedir o funcionamento do restante do Painel.

## Tratamento de falhas

- Sentry indisponível: mostrar aviso e continuar com dados do Supabase.
- Grafana indisponível: mostrar aviso e continuar com dados do Supabase.
- Supabase indisponível: mostrar estado degradado, sem quebrar a navegação.
- Falha ao marcar evento como resolvido: manter o estado atual e permitir nova tentativa.
- Falha ao executar uma ação administrativa: exibir motivo seguro e registrar o evento.

## Testes

- Autorização: administrador comum não pode consultar receita individual.
- Autorização: conta proprietária pode consultar a central.
- API financeira: cálculos por período, parceiro e status.
- Integração: falha dos serviços externos não derruba a página.
- Segredos: nenhuma chave é exposta na resposta da API.
- Ações: reexecução de rotina e marcação de resolução confirmam permissão e resultado.
- UI: filtros, estados vazio/carregando/erro, gráficos e atalhos administrativos.

## Fora do escopo

- Substituir todas as telas administrativas.
- Criar um Datadog/Grafana auto-hospedado.
- Alterar o valor dos planos pelo Painel sem usar os fluxos existentes.
- Histórico além da retenção dos planos gratuitos (14 dias no Grafana e 30 dias no Sentry).
- Servidor dedicado ou infraestrutura auto-hospedada.
