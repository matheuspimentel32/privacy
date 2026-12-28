# 0005. Permissões e separação de funções

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

- Perfis de várias origens se somam. As travas prevalecem: administrador nunca revisa nem aprova.
- Sem acesso, 404 igual ao de registro inexistente. A trilha registra o acesso negado.
- Substituto do Encarregado é uma pessoa definida na tela e só decide no período de ausência.
- Excluir uma pessoa apaga nome, e-mail e Object ID. A trilha mantém o número.

## Alternativa descartada

Responder 403 revelaria que o registro existe.
