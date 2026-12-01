# Homologação segura e correções bloqueadoras — Design

## Objetivo

Deixar a árvore local pronta para uma release de homologação, corrigindo os bloqueadores confirmados de segurança, autenticação e integridade financeira, sem alterar o banco Supabase principal, sem executar pagamentos reais e sem fazer commits.

## Restrições

- O Supabase configurado é o banco principal: nenhuma migration, escrita remota ou E2E com efeitos colaterais será executada nele.
- Todas as correções de schema, functions, policies e grants ficarão em **um único arquivo SQL novo**, idempotente, para revisão e aplicação manual pelo usuário.
- Migrations antigas não serão alteradas.
- Não haverá commit, push, deploy ou alteração de credenciais.
- Build, typecheck e testes serão executados somente em ambiente isolado, sem segredos e sem rede externa. Se esse isolamento não estiver disponível, a validação será registrada como pendente.
- Mercado Pago será validado por testes locais de assinatura e autorização; nenhuma cobrança será criada.

## Arquitetura

A entrega terá uma migration corretiva consolidada e alterações mínimas nos pontos de decisão das APIs. O `service_role` continuará restrito ao servidor. Funções chamadas exclusivamente pelo webhook deixarão de ser executáveis por `anon` e `authenticated`; functions usadas por usuários terão autorização explícita e escopo por proprietário.

A exposição pública de parceiros usará uma projeção com colunas explicitamente seguras, em vez de `SELECT *` na tabela protegida apenas por RLS de linha. A avaliação pública seguirá o mesmo princípio e retornará apenas os campos exibidos pela página.

## Escopo desta etapa

### Banco de dados — um SQL novo

1. Remover a leitura pública irrestrita da tabela `partners` e disponibilizar somente uma projeção pública segura para parceiros ativos.
2. Restringir `get_service_net_total`, métricas de parceiros e RPCs de webhook aos chamadores autorizados.
3. Impedir que `process_mp_preapproval_webhook` e `process_mp_payment_webhook` sejam chamadas por clientes comuns.
4. Permitir o tipo de notificação `payment_received` de forma compatível com as RPCs de pagamento.
5. Corrigir `is_partner()` para não confiar em `profiles.partner_id` editável e proteger esse vínculo contra autoatribuição.
6. Criar operações controladas para ativar/desativar 2FA e reiniciar sua verificação por sessão.
7. Fazer `get_service_order_by_rating_token` retornar somente os campos necessários.
8. Exigir propriedade ou token válido para avaliações e tornar a gravação atômica contra envios concorrentes.
9. Restringir exclusão de pedidos pelo cliente a pedidos próprios, pendentes e integralmente não pagos; preservar a operação administrativa.
10. Bloquear INSERT/UPDATE pelo cliente de `payment_status`, `amount_paid`, `payments`, `payment_confirmed` e estados equivalentes que confirmem pagamento ou ativação sem o gateway.
11. Exigir pagamento também dos itens de produto antes de concluir um pedido e impedir conclusão direta pelo cliente fora das transições permitidas.
12. Manter assinaturas de cliente pendentes até confirmação e validar preço/vínculos no servidor, não no navegador.
13. Criar intenções de pagamento persistidas e chaves estáveis, com obtenção atômica da intenção antes de chamar o Mercado Pago.
14. Adicionar unicidade para identificadores de pagamento no histórico e locks transacionais em `apply_so_payment`, evitando crédito duplicado e lost update.
15. Alinhar os status financeiros inglês/português na sincronização entre OS, item e pedido.
16. Completar as colunas/estados de `partner_subscriptions` necessários aos fluxos existentes e permitir cancelamento pelo sistema sem depender de um admin humano no JWT.
17. Aplicar grants mínimos e revogações explícitas às functions privilegiadas alteradas.

### APIs e fluxos Next.js

1. Exigir propriedade, participação na equipe ou administração antes de ler ou salvar uma equipe de serviço.
2. Corrigir a chamada da RPC de salvamento de equipe para preservar a identidade do usuário autenticado.
3. Implementar a validação do header `x-signature` do Mercado Pago no formato documentado, com comparação segura e comportamento fail-closed em produção.
4. Processar `payment`, `preapproval`, `subscription_preapproval` e `subscription_authorized_payment`, consultando cada recurso no endpoint correto do Mercado Pago.
5. Não marcar eventos como processados quando uma RPC falhar; devolver status que permita retry sem perder a conciliação e registrar o erro de forma sanitizada.
6. Tornar a idempotência de `/mercadopago/pay` estável por intenção persistida e corrigir o fallback sem split para usar a resposta HTTP bem-sucedida, evitando cobrança acompanhada de resposta de recusa.
7. Interromper `/pay` antes da cobrança quando o client privilegiado não estiver disponível e propagar falhas de baixa local em vez de retornar sucesso indevido.
8. Calcular o restante considerando pagamentos parciais e nunca aplicar o valor integral repetidamente a cada item.
9. Corrigir o cancelamento remoto para o contrato `canceled`, verificar a resposta do Mercado Pago antes do cancelamento local e fazer o caminho administrativo cancelar também a cobrança recorrente.
10. Remover do checkout gravações otimistas de serviço `pago` e assinatura `active`; alinhar os valores ao schema e à confirmação do gateway.
11. Exigir token de cartão no histórico e refletir `approved`, `pending` e `rejected` corretamente na UI.
12. Fazer OAuth informar conexão somente após persistir conta e tokens com um `mp_account_id` válido.
13. Preservar os cookies de sessão no redirect de `/auth/callback`.
14. Reiniciar o desafio 2FA no login/logout, permitir sua ativação por RPC e bloquear APIs administrativas/de parceiro enquanto o desafio estiver pendente.
15. Fazer a verificação 2FA falhar explicitamente quando a configuração de servidor estiver ausente, sem informar sucesso não persistido.
16. Derivar remetente e permissões de notificações da sessão; impedir eventos financeiros falsificados pelo cliente.
17. Restringir a busca server-side de logos a destinos explicitamente permitidos, eliminando SSRF arbitrário.
18. Ajustar consumidores públicos de parceiros para usar a projeção segura.

### Qualidade e release local

1. Remover o ignore genérico de `/supabase`, mantendo artefatos temporários e locais ignorados, para que a nova migration possa ser versionada quando o usuário decidir atualizar o Git.
2. Adicionar testes focados para assinatura/tópicos/retry do webhook, intenções idempotentes, fallback de split, cancelamento, checkout sem confirmação otimista, cookies do callback, autorização de equipe e validação de URLs de logo.
3. Adicionar scripts de teste à aplicação e fazer o Playwright usar build de produção quando a suíte E2E for executada em ambiente isolado.
4. Executar as verificações locais isoladas disponíveis e registrar resultados e limitações.
5. Produzir um roteiro curto para aplicação manual do SQL e posterior homologação com banco separado.

## Fora desta primeira etapa

- Aplicação da migration no banco principal.
- Testes E2E contra o banco principal ou cobranças reais.
- Refatoração geral de páginas grandes.
- Paginação completa de dashboard/relatórios e reformulação do backup; serão tratados na etapa de confiabilidade operacional após os bloqueadores de segurança.
- Política de reembolso/chargeback/inadimplência e a regra de trial/transição promocional: exigem decisão de negócio e permanecem como bloqueadores de assinaturas até a etapa específica.
- PWA, crons não financeiros, observabilidade e testes de carga: etapa operacional posterior.
- Commit, push e deploy.

## Tratamento de erros

- Autorização e validação de webhook falharão fechadas.
- Ausência de configuração obrigatória em produção retornará erro controlado, sem registrar segredos ou dados pessoais.
- Nenhuma alteração tentará reparar dados reais automaticamente.
- Se já existirem pagamentos duplicados que impeçam uma constraint única, a migration abortará com uma mensagem de reconciliação em vez de apagar ou escolher registros automaticamente.
- A migration conterá apenas mudanças idempotentes e compatíveis com a sequência atualmente presente no repositório.

## Critérios de aceite

- Um parceiro não consegue ler ou alterar equipe, métricas ou valores de outro parceiro.
- Um usuário comum não consegue executar RPCs exclusivas de webhook nem ativar assinaturas diretamente.
- Consultas públicas não retornam CPF, endereço, tokens, comissões ou dados internos.
- O webhook aceita assinatura legítima no formato documentado, processa os tópicos suportados e rejeita assinatura inválida sem gerar erro 500.
- Falhas transitórias de banco não marcam o evento como processado e permitem retry; retries bem-sucedidos não duplicam crédito.
- Duas tentativas para a mesma intenção usam a mesma chave e não criam duas cobranças; o fallback de split não retorna recusa após cobrança bem-sucedida.
- Clientes não conseguem inserir ou atualizar registros para `pago`/`active` nem concluir produtos sem pagamento.
- Cancelamento local só é confirmado após cancelamento remoto válido, inclusive no caminho administrativo.
- OAuth/magic link/recovery mantêm a sessão após o callback.
- Um admin/parceiro com 2FA pendente não consegue chamar APIs privilegiadas diretamente.
- A ativação e um novo desafio de 2FA funcionam sem depender de UPDATE bloqueado pelo RLS/trigger.
- O SQL novo não modifica migrations antigas e não é aplicado pelo agente.
- As verificações isoladas disponíveis passam; qualquer validação não executável fica explicitamente pendente.
