# 0022. Avisos de prazo por e-mail

- **Situação:** Aceita. Substitui a P3 do [ADR 0008](0008-pendencias-provisorias.md).
- **Data:** 30/12/2026

## Decisão

O dono do produto decidiu avisar também por e-mail quem tem prazo a cumprir.

- **Envio:** Microsoft Graph, como aplicativo com certificado, limitado a uma caixa. Não há opção de usuário e senha na tela nem no código. Passo a passo em [configurar-email-microsoft.md](../configurar-email-microsoft.md).
- **Padrão simulado:** a mensagem aparece em Administração, Notificações, e nada sai. O envio real exige `MAIL_MODE=graph` e `MAIL_CERTIFICATE` no servidor.
- **Conteúdo:** tipo de aviso, código do registro, prazo e link. Nunca nome de atividade, de pessoa ou de titular. O link pede a entrada no sistema.
- **Destinatário:** pessoa ativa, com acesso ao registro na hora do envio e e-mail em domínio autorizado. Vale o grupo da última entrada: quem nunca entrou não recebe.
- **Quando:** etapa nova e devolução, em até um minuto. O resto vai em um e-mail por dia, a partir das 8 horas. Dias úteis são de segunda a sexta, sem feriados.
- **Sem repetição:** cada aviso tem uma chave por pessoa, gravada antes do envio. Se o servidor cair durante o envio, a mensagem não é repetida e aparece como falha.
- **Falha:** cinco novas tentativas, após 1, 5, 15, 60 e 240 minutos. Depois, aviso ao administrador no sistema.
- **Trilha:** tipo, número da pessoa, horário e resultado. Sem endereço nem texto.
- **Certificado:** no cofre de segredos. Não vai para o código, o banco nem a cópia do sistema.
- **Idioma:** português. O sistema não guarda no servidor o idioma de cada pessoa.

## Banco e volta

A migration `0013` cria três tabelas e não altera as demais. A volta apaga configuração, fila e histórico de envio. A cópia do sistema não muda.

## Alternativas descartadas

- SMTP com usuário e senha: a Microsoft está desativando.
- `Mail.Send` no Entra ID: valeria para todas as caixas.
- Biblioteca da Microsoft: a assinatura cabe em poucas linhas com o que o Node já traz.
