# 0008. Pendências P1 a P11

- **Situação:** Confirmada pelo dono do produto em 28/12/2026. P10 respondida em 30/12/2026
- **Data:** 28/12/2026

## Decisão

Em 28/12/2026 o dono do produto adotou os padrões da seção 21.B e depois respondeu a cada um:

| Nº | Decisão | Situação |
|---|---|---|
| P1 | **Alterada:** a solicitação guarda nome e e-mail do titular ([ADR 0013](0013-contato-do-titular.md)) | Confirmada |
| P2 | Departamento vem de grupo do Entra ID | Confirmada |
| P3 | Avisos só dentro do sistema, neste momento | Substituída pelo [ADR 0022](0022-avisos-por-email.md) |
| P4 | **Alterada:** residual Alto ou Crítico passa pelo Encarregado, por GRC e pelo aceite do departamento ([ADR 0020](0020-aceite-de-risco.md)) | Confirmada |
| P5 | Faixas da matriz da seção 12.4. Podem mudar pela tela | Confirmada |
| P6 | Revisão em 365 dias, com intervalo e início do próximo ciclo definidos pela tela ([ADR 0014](0014-ciclo-de-revisao.md)) | Confirmada |
| P7 | Tudo começa pendente. O CGDP marca como revisada no sistema | Confirmada quanto ao início pendente |
| P8 | **Alterada:** o DPIA segue o departamento da atividade ligada. O DPIA sem vínculo continua no departamento de quem cadastrou ([ADR 0019](0019-dpia-ligado-ao-inventario.md)) | Confirmada |
| P9 | Descartado: o sistema não faz teste de legítimo interesse. Ele continua como base legal da LGPD | Confirmada |
| P10 | **Respondida:** todo DPIA novo é ligado a uma atividade ([ADR 0019](0019-dpia-ligado-ao-inventario.md)) | Confirmada |
| P11 | Trilha por 5 anos. SIEM: IBM QRadar, com suporte a outros produtos ([ADR 0004](0004-trilha.md)). Registros sem expurgo | Confirmada. Contato do titular: 10 anos, ajustável ([ADR 0013](0013-contato-do-titular.md)) |

## Alternativa descartada

Parar o desenvolvimento até cada resposta.
