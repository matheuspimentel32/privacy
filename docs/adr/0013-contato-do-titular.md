# 0013. Nome e e-mail do titular na solicitação

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

O dono do produto decidiu guardar nome e e-mail do titular, porque sem eles não há como responder. A decisão altera a P1 e a seção 13 da especificação.

- São os únicos dados do titular no sistema. CPF, documentos e anexos continuam fora. CPF e e-mail nos demais campos são recusados.
- Só quem responde (perfil com edição em Titulares) vê o conteúdo. Quem consulta, como CGDP e Auditoria, vê "Restrito a quem responde".
- Não vão para a trilha, os avisos nem o SIEM. A trilha registra que o contato mudou, sem o valor.
- A correção é possível enquanto a solicitação está em aberto. Trocar o e-mail pede nova confirmação de identidade.
- O sistema não envia e-mail. O Encarregado copia o texto e o endereço.
- O campo "Referência do titular" saiu: existia para evitar os dois campos. O conteúdo dele passou para a referência da evidência.

## Prazo de guarda

O dono do produto definiu 10 anos, com ajuste de 1 a 30 em Administração, Configurações, Solicitações de titulares.

- **Motivo:** comprovar que as informações foram prestadas. A LGPD não fixa prazo: pede finalidade e permite conservar para obrigação legal ou regulatória (art. 16) e para o exercício de direitos em processo (art. 7º, VI). O prazo geral de prescrição do Código Civil é de 10 anos (art. 205).
- **Contagem:** da última movimentação da solicitação respondida ou encerrada. Em aberto, o contato nunca sai.
- **Ao fim:** uma tarefa diária remove nome e e-mail e troca o nome nos textos por "[titular removido]". Protocolo, datas e respostas continuam. A remoção fica na trilha, sem o conteúdo.
- **Reabertura depois da remoção:** o contato é informado de novo e a identidade é confirmada de novo.
- **Limites:** apelido, nome parcial ou nome anterior a uma correção não são reconhecidos nos textos. Cópias de segurança antigas mantêm o contato até vencerem.
- O Encarregado e o Jurídico devem confirmar o prazo.

## Alternativa descartada

Manter só a referência de onde o contato está guardado: obrigaria a procurar o endereço fora do sistema a cada resposta.
