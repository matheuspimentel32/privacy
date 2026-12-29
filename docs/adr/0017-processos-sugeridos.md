# 0017. Processo novo como sugestão e ajustes do teste de tela

- **Situação:** Aceita
- **Data:** 29/12/2026

## Decisão

O teste de tela de 29/12/2026 mostrou que um erro de digitação virava processo sem aviso.

- **Conferência do CSV:** mostra os processos que não existem no cadastro.
- **Quem não administra:** o processo criado, por CSV ou no formulário, vale na hora para a atividade e fica como sugestão. O administrador aprova ou passa as atividades para um processo oficial do mesmo departamento, em Cadastros, Sugestões.
- **Quem administra:** o processo entra como oficial.
- **Painel, Consulta e Trilha:** só leitura. O nível "Editar" deixa de existir neles. O valor antigo gravado é lido como "Consultar" e corrigido quando o perfil é salvo.
- **Aviso de devolução:** só para quem fez o envio. Se a pessoa saiu do sistema, vai para quem pode corrigir.
- **Prazo de resposta ao titular acima de 15 dias:** a tela alerta, citando a LGPD, art. 19, II, e não impede.

## Alternativas descartadas

- Bloquear a atividade até a aprovação do processo: pararia o cadastro à espera do administrador.
- Impedir prazo de resposta acima de 15 dias: o alerta basta.
