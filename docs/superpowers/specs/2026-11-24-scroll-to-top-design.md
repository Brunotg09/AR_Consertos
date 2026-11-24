# Design: início de toda rota no topo

## Objetivo

Garantir que qualquer troca de página no site público, no painel do parceiro ou no painel administrativo seja exibida no topo do documento. O comportamento anterior de salvar e restaurar a posição de scroll fica definitivamente removido.

## Abordagem escolhida

Usar um hook global no layout do cliente:

1. observar a rota atual com `usePathname()`;
2. desativar a restauração automática do navegador por meio de `history.scrollRestoration = "manual"`;
3. após cada mudança de pathname, executar `window.scrollTo(0, 0)`;
4. manter a navegação interna por hash funcional, rolando explicitamente para o elemento de destino.

A alternativa de repetir o comportamento em cada página foi descartada por ser maiseas de manter. O uso do `ScrollRestoration` do framework foi descartado por não ser necessário e poder conflitar com o App Router.

## Componentes afetados

- `src/hooks/useScrollToTop.ts`: novo hook responsável pelo reset global.
- `src/components/ConditionalLayout.tsx`: substitui `useScrollRestoration()` por `useScrollToTop()`.
- `src/hooks/useScrollRestoration.ts`: será removido, pois salva e restaura a posição antiga e causa o comportamento incorreto.

## Fluxo de dados

- `usePathname()` fornece a rota atual.
- O efeito dependente do pathname detecta a troca de rota.
- Se houver hash, o elemento correspondente recebe `scrollIntoView()`.
- Sem hash, a janela é enviada para `(0, 0)`.
- `history.scrollRestoration = "manual"` impede que o navegador reaplique uma posição salva durante reloads ou navegações de histórico.

## Tratamento de casos-limite

- hash inexistente: executa o reset para o topo;
- ambiente sem `window`: o efeito não é executado;
- primeira renderização: o navegador também é impedido de restaurar a posição;
- rota alterada por link, menu, `router.push` ou voltar/avançar: todas passam pelo mesmo pathname e recebem o reset.

## Validação

1. executar `npx tsc --noEmit`;
2. executar `npx next build`;
3. testar no navegador: rolar uma página, navegar para outra e confirmar `scrollY === 0`;
4. testar voltar/avançar e uma navegação com hash.
