# 0019. DPIA ligado ao inventário

- **Situação:** Aceita
- **Data:** 30/12/2026

## Decisão

O dono do produto decidiu que o DPIA parte de uma atividade do inventário.

- **Criação:** salvar a atividade com "Requer DPIA", pela tela ou por CSV, cria um rascunho com os dados dela. "Novo DPIA" pede a escolha da atividade.
- **Um por atividade:** o banco impede o segundo DPIA em vigor ou em andamento. Cancelado não conta.
- **Rascunho:** pode ficar incompleto, mas não aceita valor inválido. Os campos obrigatórios são cobrados no envio.
- **Visibilidade:** segue o departamento da atividade, inclusive quando ela muda de dono.
- **Nomes:** processo e atividade vêm do inventário e não são digitados no DPIA ligado.
- **Base legal:** o DPIA aceita várias. Só são copiadas as que valem para os dados da atividade: art. 11 da LGPD com dado sensível, art. 7º sem ele.
- **Retenção:** copiada só quando existe item ativo de mesmo nome na lista do DPIA.
- **Transferência internacional:** "Sim" com algum local fora do Brasil, "Não" só com o Brasil, em branco sem local.
- **Mudança na atividade:** o DPIA guarda o que foi copiado e mostra os campos que mudaram depois. O rascunho pode ser atualizado. O aprovado só recebe a sugestão de reavaliar.
- **"Não requer":** com rascunho em aberto, pede justificativa e cancela. Por CSV, a linha é recusada. DPIA já enviado ou aprovado não muda, e quem aprova recebe um aviso.
- **DPIAs anteriores:** continuam válidos, com a marca "Sem vínculo com o inventário". Podem ser vinculados uma vez. Se a atividade tiver rascunho, a pessoa confirma a troca e ele é cancelado.
- **Rascunho parado:** destacado depois de 15 dias sem alteração.

## Banco e volta

- A migration `0010` não altera registro existente.
- A volta apaga rascunhos e cancelados, que a versão anterior não conhece. Enviados e aprovados ficam. Exportar a cópia completa antes.
- Cópias completas geradas antes desta versão são recusadas na restauração.

## Alternativas descartadas

- Copiar o departamento para o DPIA: ficaria desatualizado quando o processo mudasse de dono.
- Cancelar o rascunho pelo CSV: o arquivo não tem a justificativa.
