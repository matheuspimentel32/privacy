# 0021. Transferência internacional por país

- **Situação:** Aceita
- **Data:** 30/12/2026

## Decisão

O dono do produto decidiu trocar o alerta do art. 33 por um registro da garantia de cada país.

- **Um registro por país:** cada local fora do Brasil escolhido em "Localização geográfica" abre uma linha com a garantia e a referência do contrato. O país vem dali e não é digitado de novo.
- **Garantias:** sete opções, com explicação e exemplo sempre à vista. Os textos mudam em Configurações, Campos.
- **Contrato:** só a referência em texto, até 200 caracteres. Não há envio de arquivo. CPF e e-mail são recusados.
- **"Ainda não sei":** salva e abre pendência e aviso para quem aprova DPIA.
- **País reconhecido pela ANPD:** marca no cadastro de Localização, com norma e data, mantida pelo administrador. Nenhum país fica no código. Se a marca for retirada, as atividades que dependem dela voltam a ter pendência.
- **Atividades antigas:** continuam válidas, com a pendência "Completar transferência internacional". A próxima edição pede a garantia.
- **DPIA ligado:** recebe os três campos da atividade e os acompanha até o envio. Depois, a diferença aparece como divergência.
- **Sem dados pessoais:** a LGPD não alcança a atividade, e o bloco não aparece.

A União Europeia está pronta para importar em `docs/cadastros/paises-reconhecidos-anpd.csv`, porque o projeto não traz listas na instalação ([ADR 0010](0010-repositorio-vazio.md)). A lista final é validada pelo Jurídico.

## Banco e volta

- A migration `0012` não altera nenhuma atividade. O banco recusa cláusula sem contrato e "Outra hipótese" sem explicação.
- A volta apaga garantias, contratos e reconhecimentos. Exportar a cópia completa antes.
- Cópias geradas antes desta versão são recusadas na restauração.

## Alternativas descartadas

- Guardar a pendência no banco: ela é calculada na leitura, para nunca divergir do cadastro.
- Lista de países no código: a ANPD pode reconhecer outros ou rever a decisão.
