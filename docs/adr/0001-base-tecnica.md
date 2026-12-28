# 0001. Base técnica

- **Situação:** Aceita
- **Data:** 28/12/2026

## Decisão

Monorepo npm com React 19, Vite, Tailwind, NestJS, Prisma, PostgreSQL 16 e pg-boss, em TypeScript.
- **Diferença da especificação:** React 19 no lugar do 18, que já não recebe correções regulares.
- **pg-boss** usa o próprio PostgreSQL. Não há Redis.
- **Migrations:** `0001` cria a estrutura e `0002` as travas de integridade. A aplicação roda sem DDL.

## Alternativa descartada

React 18 exigiria migração logo após a entrega.
