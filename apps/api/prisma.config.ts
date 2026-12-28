import { defineConfig } from 'prisma/config';
// A URL das migrations usa o dono do banco. A aplicação conecta com outro usuário, sem DDL.
// Sem a variável, só funcionam comandos que não abrem conexão (generate, diff, format).
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? 'postgresql://sem-conexao.invalid/none' },
});
