# 0014. Ciclo de revisão do inventário

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

Em Administração, Configurações, Prazos de revisão, há o intervalo em dias (padrão de 365) e a data de início do próximo ciclo, opcional.

- **Sem data:** cada atividade vence depois do intervalo, contado da própria revisão.
- **Com data:** todas as revisões vencem na véspera do ciclo. Na data, tudo volta para revisão. Os ciclos seguintes se repetem no intervalo.
- Exemplo: revisão feita 250 dias antes do ciclo vale 249 dias, e não 365.
- Atividade nova ou importada começa pendente. O CGDP a marca como revisada. Quem editou por último não revisa.
- Mudar a data vale na hora para todas as atividades, pede confirmação de identidade e fica na trilha.

## Alternativa descartada

Guardar o vencimento em cada atividade: mudar o ciclo exigiria regravar o inventário.
