# 0015. Textos com a redação da LGPD

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

Quando a LGPD define um termo, a tela mostra o texto da lei, com o artigo. Decisão do dono do produto, que forneceu a norma.

- As definições ficam em `packages/shared/src/i18n/lgpd.ts`. Um teste compara cada uma com o artigo citado, em `packages/shared/test/lgpd-vigente.txt`.
- Vale a redação vigente em 28/12/2026. O texto compilado do Planalto traz também as redações anteriores, que foram retiradas.
- "Dados sensíveis" passou a "dados pessoais sensíveis", e "descarte" a "eliminação". "Dados comuns" saiu da tela: a lei não usa a expressão.
- O texto em inglês é tradução livre.
- As planilhas mantêm as colunas "Dados comuns" e "Dados sensíveis", para não invalidar arquivos já preenchidos. A lista aceita o nome novo e o anterior.

## Termos do sistema que a lei não define

- **Base legal:** a lei fala em "hipóteses" (arts. 7º e 11). A ajuda do campo explica.
- **DPIA:** a lei fala em "relatório de impacto à proteção de dados pessoais" (art. 5º, XVII). A sigla ficou, com o nome da lei na tela.
- **DPO:** a lei fala em "encarregado".
- **Risco inerente, risco residual, retenção e controles:** vêm da metodologia de risco.

## Rótulo de classificação

"RESTRITO" saiu do cabeçalho e do rodapé dos PDFs, a pedido do dono do produto.

## Se a lei mudar

Atualizar o arquivo da lei no teste. O teste aponta os textos que precisam acompanhar.
