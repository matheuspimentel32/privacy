# 0020. Análise de GRC e aceite formal de risco

- **Situação:** Aceita
- **Data:** 30/12/2026

## Decisão

O dono do produto decidiu que o DPIA com residual Alto ou Crítico não termina na aprovação do Encarregado.

- **Fluxo:** Encarregado, com parecer de ao menos 20 caracteres; análise de GRC; aceite do departamento dono do processo. Parecer desfavorável ou recusa devolve para ajuste, e o novo envio percorre tudo outra vez.
- **Quando:** vale o residual da decisão do Encarregado, a partir do nível configurado na Matriz de risco. Padrão: Alto.
- **Permissões:** "Analisar risco" e "Aceitar risco" podem ir para qualquer perfil, menos o de administrador. "Aceitar risco" vale só para o departamento da pessoa, mesmo com perfil que vê todos.
- **Perfil Riscos (GRC):** consulta Painel, Inventário, Consulta e DPIAs, e já nasce com "Analisar risco". Não acessa Titulares.
- **Quatro pessoas:** quem enviou, o Encarregado, GRC e quem aceita são diferentes, conferidos no servidor a cada etapa do mesmo envio.
- **Identidade:** confirmada no parecer de GRC, no aceite e na recusa.
- **Reavaliação:** até 12 meses para Alto e 6 para Crítico, configurável. O aceite vale até a data, inclusive. Depois dela aparece "Aceite vencido", calculado na leitura.
- **Aceite imutável:** o banco recusa alterar e excluir. A exceção é a restauração de uma cópia completa, que troca todos os registros.
- **Sem quem aceite:** o DPIA para e o administrador recebe um aviso que não pode ser desligado. Conta quem está ativo e já entrou no sistema, pelos grupos da última entrada, e não participou de outra etapa.
- **Aprovados antes da regra:** não mudam e aparecem no filtro "Aprovado sem aceite de risco".

## Banco e volta

- A migration `0011` não altera DPIA existente. Guarda na pessoa os grupos da última entrada, apagados junto com os dados dela.
- A volta apaga pareceres de GRC, aceites e o perfil. Exportar a cópia completa antes.
- Cópias geradas antes desta versão são recusadas na restauração.

## Alternativas descartadas

- Gravar a situação "Aceite vencido" por rotina diária: a data já basta, e uma rotina parada esconderia o vencimento.
- Consultar os grupos no Microsoft Graph: exigiria uma permissão nova no Entra ID.
