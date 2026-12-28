# 0006. Exportação e importação

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

- Exportação em segundo plano, com arquivo temporário no S3 e apagado depois do prazo. Só quem pediu baixa.
- CSV com cabeçalhos sempre em português: o arquivo exportado serve para importar.
- Importação de listas, departamentos e inventário com modelo, prévia e confirmação do mesmo arquivo.
- A cópia completa não leva perfis, pessoas, trilha nem segredos.

## Alternativa descartada

Gerar o arquivo na própria requisição prenderia o servidor.
