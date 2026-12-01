# Design — Reembolso, chargeback, inadimplência, trial e promoção

**Data:** 2026-11-30
**Status:** desenho aprovado pelo usuário nas quatro seções de revisão
**Escopo:** regras de negócio e arquitetura para pagamentos avulsos e assinaturas de parceiros
**Restrições:** sem pagamentos reais, sem escrita no banco principal, sem deploy e sem commit

## 1. Problema

O comportamento atual permite divergência entre Mercado Pago e banco local:

- trocar de plano pode cancelar apenas localmente e manter a cobrança antiga;
- o trial e a contagem promocional podem divergir do preço configurado no MP;
- reenvios de webhook podem incrementar a contagem promocional mais de uma vez;
- reembolso e chargeback não revertem valores locais;
- `grace_period` conflita com o CHECK de assinatura;
- não existe rotina de inadimplência nem de expiração de cortesia;
- uma assinatura pode continuar sendo cobrada após downgrade.

Esta especificação fecha as regras de negócio antes da implementação.

## 2. Decisões aprovadas

### 2.1 Oferta de lançamento

1. **30 dias grátis**, seguidos de **4 cobranças aprovadas de R$ 34,99**.
2. A partir da **5ª cobrança**, o valor passa a **R$ 49,99**.
3. A oferta é válida **uma única vez por parceiro**. Cancelar e assinar novamente não reinicia trial ou promoção.
4. A promoção termina por **quantidade de pagamentos aprovados distintos**, nunca por calendário. Atraso não consome parcela promocional.
5. A contagem não usa o evento `authorized`: ele apenas autoriza a assinatura e inicia o trial.
6. Cortesia é concessão administrativa separada e não consome a oferta de lançamento.

### 2.2 Ativação e troca de plano

1. Antes da autorização do MP, o parceiro permanece no **Básico**. Falha ou abandono não libera Premium.
2. A autorização ativa o Premium e marca a oferta como utilizada.
3. Toda troca de plano ou nova assinatura que substitua uma recorrência deve **cancelar o preapproval anterior no MP antes da alteração local**.
4. Se o cancelamento remoto falhar, a operação aborta sem alterar o plano local.
5. Não pode existir uma segunda recorrência criada por clique duplicado ou retry.

### 2.3 Cortesia

1. Admin pode conceder Cortesia com ou sem `expires_at`.
2. Com data, o retorno ao Básico é automático no vencimento.
3. Sem data, a Cortesia vale até o admin alterar.
4. Conceder Cortesia não ativa trial ou promoção posteriormente consumida indevidamente.

### 2.4 Inadimplência

1. Parcela recusada ou preapproval pausado por falta de pagamento inicia **7 dias de carência**.
2. Durante a carência, o Premium permanece ativo e o parceiro recebe avisos de pendência.
3. Eventos repetidos não prorrogam a primeira data-limite.
4. Pagamento aprovado dentro da carência restaura `active` automaticamente.
5. Após os 7 dias: **Básico + preapproval pausado no MP**. A pausa remota ocorre antes da alteração local.
6. Se a pausa remota falhar, o sistema mantém o estado anterior, registra alerta e tenta novamente; não simula downgrade concluído.
7. Depois do downgrade, a reativação é manual, em nova assinatura a R$ 49,99, sem trial/promoção.

### 2.5 Reembolso

1. Somente **admin** executa, com valor e motivo obrigatórios. Cliente/parceiro solicitam pelo suporte.
2. Reembolsos podem ser **parciais e múltiplos**, limitados ao saldo efetivamente pago.
3. O reembolso é executado **primeiro no MP**; depois é registrado localmente com `refund_id` e dados de auditoria.
4. O webhook posterior reconcilia o mesmo reembolso sem duplicá-lo.
5. O saldo nunca pode ficar negativo.
6. Reembolso de parcela de assinatura não muda o plano automaticamente.

### 2.6 Chargeback

1. Todo chargeback gera evento financeiro e segue a regra operacional de pedido/OS.
2. Chargeback de parcela de assinatura causa **Básico + preapproval pausado imediatamente**, com revisão manual para eventual retorno.
3. Chargeback é tratado como mais grave que reembolso manual.

### 2.7 Efeito operacional de reversões

1. Pedido/OS **não iniciado**: cancela e devolve estoque.
2. Pedido/OS **em andamento, concluído ou entregue**: reverte apenas o financeiro; qualquer ação operacional é decisão manual do admin.
3. Estoque nunca é devolvido duas vezes para o mesmo evento.

### 2.8 Split

1. Reembolso/chargeback registra o valor a recuperar do parceiro/equipe.
2. A conciliação é **manual** nesta fase.
3. Não há débito automático de futuros repasses nem presunção de que a plataforma absorva o valor.

## 3. Arquitetura

### 3.1 Ledger financeiro mínimo

Nova tabela `payment_events`, somente com inserções, para representar fatos financeiros:

- `approved`
- `rejected`
- `refunded`
- `chargeback`

Cada evento contém, no mínimo:

- identificador interno;
- provedor e `mp_payment_id`;
- tipo e valor;
- alvo (`order_item`, `order`, `service_order` ou `partner_subscription`);
- ocorrência e criação;
- chave externa idempotente;
- payload sanitizado;
- ator e motivo quando for ação administrativa;
- `refund_id`/identificador de disputa quando disponível.

A chave externa usa o identificador da notificação do MP quando disponível. Na ausência dele, usa impressão digital determinística do evento, incluindo recurso, status, valor e data de atualização. Assim:

- reenvio do mesmo webhook não conta de novo;
- dois reembolsos parciais diferentes continuam sendo dois eventos;
- um reembolso criado pela rota e confirmado pelo webhook é reconciliado pelo `refund_id`.

O ledger não é um sistema contábil completo. `payment_history` continua registrando cobranças aprovadas; `payment_events` é a referência para reversões e conciliação.

### 3.2 Saldos derivados

Para cada alvo:

```text
saldo_pago = aprovado - reembolsado - chargeback
```

O resultado é limitado ao intervalo entre zero e o total do alvo. Valores acima do total sinalizam inconsistência para revisão, sem criar saldo negativo.

Mapeamento de estado:

- saldo igual ao total: `paid` / `pago`;
- saldo maior que zero e menor que o total: `partial` / `pago_parcial`;
- saldo zero após reversão: `refunded` / `cancelado`;
- saldo zero sem pagamento: `pending` / `pendente`.

`payment_intents` passa a aceitar também `partially_refunded`, `refunded` e `chargeback`, além dos estados atuais.

### 3.3 Assinaturas

Estados permitidos:

- `pending`: aguardando autorização; benefício Básico;
- `active`: assinatura autorizada; benefício Premium;
- `grace_period`: inadimplente em carência; benefício Premium até `grace_ends_at`;
- `paused`: cobrança pausada; benefício Básico;
- `cancelled`: cancelada; benefício Básico;
- `expired`: encerrada; benefício Básico.

Uma assinatura **vigente** é aquela em `pending`, `active` ou `grace_period`. Um índice parcial garante no máximo uma vigente por parceiro. Estados `paused`, `cancelled` e `expired` são históricos e não impedem nova assinatura.

Campos necessários incluem `started_at`, `expires_at`, `grace_ends_at`, `current_period_start`, `current_period_end`, `promo_payments_count`, `price_transition_pending`, `mp_transaction_amount` e `mp_preapproval_id`.

Cada pagamento recorrente aprovado renova `current_period_start/end` de forma idempotente.

## 4. Fluxos

### 4.1 Assinatura elegível

1. Verifica `partners.launch_offer_used_at` e ausência de recorrência vigente incompatível.
2. Cancela preapproval anterior no MP, se existir.
3. Cria preapproval com 30 dias grátis e recorrência de R$ 34,99, com referência externa estável e idempotência.
4. Mantém Básico enquanto `pending`.
5. Na autorização: ativa Premium, grava `launch_offer_used_at`, inicia `promo_payments_count = 0` e registra o valor atual no MP.
6. Cada parcela aprovada distinta incrementa a contagem.
7. Após a 4ª aprovação, executa `PUT` para R$ 49,99 no MP, valendo para a 5ª.
8. Se o `PUT` falhar, marca `price_transition_pending`; o cron tenta novamente. O valor local só muda após confirmação remota.

### 4.2 Assinatura sem elegibilidade

1. Não recebe trial nem preço promocional.
2. Nasce a R$ 49,99.
3. Segue as mesmas regras de autorização, inadimplência e cancelamento.

### 4.3 Transição promocional

- O contador representa pagamentos aprovados distintos, não chamadas de webhook.
- `authorized` não incrementa nem reinicia o contador.
- A 4ª aprovação dispara a tentativa imediata de atualização de preço.
- O cron diário processa apenas transições pendentes, inclusive assinaturas em carência.
- O valor exibido ao parceiro é `mp_transaction_amount`, confirmado pelo MP.

### 4.4 Inadimplência

1. `rejected` de parcela ou preapproval `paused` abre carência de 7 dias.
2. A primeira data-limite é preservada em eventos posteriores.
3. Aprovação dentro da carência limpa `grace_ends_at` e reativa a assinatura.
4. Após o vencimento, o cron pausa o preapproval e então muda o benefício para Básico.
5. Falha remota deixa a operação pendente e alerta o admin.
6. Reativação após downgrade exige nova assinatura sem oferta.

### 4.5 Reembolso manual

1. Admin informa alvo, valor e motivo.
2. O backend valida saldo e estado do alvo.
3. Executa `POST` de reembolso no MP com idempotência.
4. Registra o evento com `refund_id`, ator, motivo e payload sanitizado.
5. Recalcula saldo e estado do alvo.
6. Aplica efeito operacional apenas se o pedido/OS não tiver iniciado.
7. Registra valor de split a conciliar, sem débito automático.

### 4.6 Chargeback

- O webhook aceita tanto `payment` com `charged_back` quanto tópico de disputa suportado pelo MP.
- O valor usa o informado pelo MP; se estiver ausente, registra reversão do saldo restante e sinaliza revisão manual.
- Assinatura: Básico + pausa imediata no MP.
- Pedido/OS: aplica o saldo e a regra operacional por andamento.
- Todo evento fica disponível para revisão administrativa.

## 5. Rotina agendada

Um único cron diário processa, em ordem:

1. transições promocionais pendentes;
2. carências vencidas;
3. cortesias expiradas.

Cada item é independente e idempotente. Falha em um item não impede os demais. O cron exige `CRON_SECRET` e será registrado no `vercel.json`.

## 6. Migração e compatibilidade

1. Nova migration criada pela CLI, separada e posterior a `homologacao_segura`; a migration anterior não será alterada.
2. Adiciona as colunas `started_at` e `expires_at` ausentes e corrige o CHECK para aceitar `grace_period`.
3. Cria ledger, campos de assinatura, índices e grants restritos a `service_role`.
4. Preserva dados existentes e marca ofertas já utilizadas para não concedê-las novamente.
5. Aborta com IDs quando houver mais de uma assinatura vigente por parceiro ou dados que impeçam constraints, sem reparo automático.
6. O backfill usa `payment_history` e registra um relatório de divergências para valores locais sem evento correspondente.
7. Nenhuma escrita será feita no banco principal durante implementação ou testes.

## 7. Notificações e auditoria

- Carência iniciada, carência próxima do fim, downgrade e reativação;
- preço promocional prestes a mudar e mudança confirmada;
- reembolso/chargeback para admin, cliente e parceiro quando aplicável;
- split pendente de conciliação apenas para admin;
- logs sem dados de cartão, tokens ou PII desnecessária.

## 8. Testes de aceite

### Regras puras

- 4 aprovações distintas mantêm R$ 34,99; a 5ª usa R$ 49,99;
- `authorized` e webhooks repetidos não alteram a contagem;
- atraso não consome parcela promocional;
- reembolsos parciais/múltiplos nunca geram saldo negativo;
- reembolso total e chargeback têm estados distintos conforme o alvo;
- carência começa uma única vez e não é prorrogada;
- pagamento dentro da carência reativa; depois dela, não reativa automaticamente;
- cortesia vence somente quando `expires_at` existe.

### Integração com mocks

- falha ao cancelar preapproval anterior aborta a troca sem escrita local;
- falha no reembolso remoto não altera saldo local;
- falha no `PUT` de preço deixa transição pendente para o cron;
- reembolso criado pela rota + webhook não duplica evento;
- estoque é devolvido uma única vez;
- assinatura pausada após carência somente após confirmação do MP.

### Banco

- índice impede duas assinaturas vigentes;
- ledger é idempotente por chave externa e `refund_id`;
- clientes não executam RPCs financeiras privilegiadas;
- duas aprovações concorrentes não incrementam a promoção duas vezes;
- reversões concorrentes não geram saldo negativo.

## 9. Fora do escopo

- defesa documental de chargeback;
- solicitação de reembolso pelo cliente;
- prorrata de upgrades;
- débito automático de parceiros/equipe;
- emissão fiscal e contabilidade completa;
- pagamentos reais durante desenvolvimento ou homologação local.
