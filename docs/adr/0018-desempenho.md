# 0018. Desempenho com muitos registros

- **Situação:** Aceita
- **Data:** 30/12/2026

## Decisão

Painel, avisos, inventário e consulta carregavam todas as fichas, com todos os itens, a cada acesso. Agora:

- **Contagens:** somadas no banco, com o mesmo limite por departamento das fichas.
- **Listas:** só as colunas e os itens que a tela mostra. A consulta lê só a página pedida.
- **Avisos:** só o que foi devolvido ou está no fim do prazo.
- **DPIAs:** a lista não traz os textos, e cada versão da matriz é lida uma vez.
- **Regras de validade e situação:** seguem no pacote compartilhado, em um só lugar.

## Medição

Máquina de desenvolvimento, dados inventados: 2.003 atividades, 47 mil itens ligados e 302 DPIAs. Mediana, com o servidor compilado.

| Tela | 1 pessoa, antes | 1 pessoa, depois | 20 juntas, antes | 20 juntas, depois |
|---|---|---|---|---|
| Painel | 955 ms | 75 ms | 17,1 s | 416 ms |
| Contadores do topo | 907 ms | 60 ms | 5,5 s | 334 ms |
| Inventário | 637 ms | 54 ms | 8,9 s | 686 ms |
| Inventário com busca | 1,1 s | 31 ms | 11,2 s | 562 ms |
| Ficha da atividade | 20 ms | 33 ms | 280 ms | 187 ms |
| Consulta de Dados | 1,4 s | 28 ms | 25,6 s | 366 ms |
| DPIAs | 205 ms | 36 ms | 4,2 s | 229 ms |

As 195 respostas comparadas, de cinco perfis, ficaram iguais às da versão anterior. Só mudou o número da ocorrência nas páginas de erro.

## Alternativas descartadas

- Guardar resultados em memória: poderia mostrar dado antigo ou de outro departamento.
- Compactar as respostas com biblioteca nova: o proxy da publicação pode fazer isso.
