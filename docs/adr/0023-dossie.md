# 0023. Dossiê da atividade em um PDF

- **Situação:** Aceita.
- **Data:** 30/12/2026

## Decisão

O botão **Gerar dossiê**, na atividade e no DPIA, reúne em um PDF tudo o que está ligado à atividade: resumo, campos, DPIA e versões, decisões, revisões, histórico da trilha e integridade.

- **Acesso:** permissão "Exportar", acesso ao inventário e aos DPIAs, e limite por departamento. O dossiê traz os dois módulos: quem não vê um deles não gera.
- **O que o sistema guarda:** número, código de conferência (SHA-256), quem gerou e quando. O PDF segue a validade dos arquivos exportados.
- **Código fora do arquivo:** escrevê-lo no PDF mudaria o próprio código. Ele aparece na tela após a geração e fica na trilha.
- **Conferir dossiê:** compara o arquivo enviado com os códigos guardados e descarta o arquivo. Exige acesso ao inventário.
- **Pendências:** aparecem no resumo e na parte de decisões. Nada é omitido por estar incompleto.
- **Trilha com divergência:** o dossiê é gerado com aviso na capa, e o administrador é avisado.
- **Histórico:** eventos da atividade e dos DPIAs, em ordem de data. As consultas de leitura são contadas, mas não listadas. Sem e-mail e sem IP.
- **Perfil de quem decidiu:** o que a pessoa tinha na hora da decisão, tirado da trilha.
- **Dados de titulares:** solicitações não entram. CPF e e-mail escritos em texto livre saem como `[CPF]` e `[e-mail]`.

## Limite conhecido

O sistema não reconhece nomes em texto livre. Há aviso nos campos de texto e antes de gerar o dossiê.

## Banco e volta

A migration `0014` cria a tabela `dossier` e uma coluna em `export_file`. A volta apaga os números e os códigos: os dossiês já entregues deixam de ser conferidos pela tela, mas o código continua na trilha. A cópia do sistema não inclui essa tabela: depois de uma restauração em outro ambiente, a conferência é feita pela trilha.
