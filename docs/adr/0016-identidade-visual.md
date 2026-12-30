# 0016. Identidade visual no molde do PMO-SI

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

As telas seguem o molde do PMO-SI, a pedido do dono do produto: foco no branco e no cinza, azul na barra e nos botões, verde da CSD nos destaques. Substitui as cores, a fonte e a barra lateral azul-escura da especificação.

- **Barra superior:** 60 px, fixa, `#1f4e79`, com linha verde. Símbolo e nome à esquerda; avisos e idioma, com bandeiras, à direita.
- **Menu:** branco, 240 px, item atual com fundo azul-claro e traço verde. Administração em grupos. Nome da pessoa e "Sair" no fim. No celular, abre pelo botão e desliza da esquerda.
- **Entrada:** cartão de 416 px com usuário, senha e, depois de "ou", o botão da Microsoft (ADR 0007).
- **Etiquetas:** cor, símbolo e texto. Verde, amarelo, vermelho, azul e cinza têm significados diferentes.
- **Celular:** as linhas das tabelas viram blocos.
- **Foco do teclado:** contorno amarelo com anel escuro.

As cores ficam em `apps/web/src/styles.css`. A matriz de risco mantém as próprias cores. O PDF usa o mesmo azul.

## Diferenças em relação ao molde

- Os ícones do menu foram mantidos, porque a falta deles era uma das melhorias apontadas no PMO-SI.
- O menu também recolhe no computador, como na especificação.
- Os links usam um azul um pouco mais escuro (`#2a6ba8`). O `#2f75b5` sobre o fundo cinza não atinge o contraste mínimo da WCAG 2.2 AA.
- Modo TV e gráfico de projeto não se aplicam a este sistema.
