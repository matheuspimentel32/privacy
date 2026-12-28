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

## Pendente

Por quanto tempo guardar nome e e-mail depois do encerramento. Até a definição, não há exclusão automática.

## Alternativa descartada

Manter só a referência de onde o contato está guardado: obrigaria a procurar o endereço fora do sistema a cada resposta.
