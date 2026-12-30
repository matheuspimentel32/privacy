-- Cria os dois usuários e o banco. Rodar uma vez, com um administrador do PostgreSQL:
--   psql "host=SERVIDOR user=postgres dbname=postgres sslmode=verify-full sslrootcert=/caminho/ca.pem" -f infra/servidor/criar-banco.sql
-- O psql pergunta as senhas, que assim não ficam no arquivo nem no histórico. Use só letras e números: elas vão dentro de um endereço.
\set ON_ERROR_STOP on
-- Dono: cria e altera tabelas. Só a migração usa.
CREATE ROLE csd_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\echo Senha do dono do banco (csd_owner):
\password csd_owner
-- Aplicação: lê e grava dados. Não cria tabela e não altera nem apaga a trilha.
CREATE ROLE csd_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\echo Senha da aplicacao (csd_app):
\password csd_app
-- Em banco gerenciado (RDS, Azure, Cloud SQL), o administrador não é superusuário: ele precisa fazer parte do dono para criar o banco em nome dele.
GRANT csd_owner TO CURRENT_USER;
CREATE DATABASE csd_privacy OWNER csd_owner ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE csd_privacy FROM PUBLIC;
GRANT CONNECT ON DATABASE csd_privacy TO csd_app;
REVOKE csd_owner FROM CURRENT_USER;
