-- Executado pelo dono do banco depois das migrations. O usuário da aplicação não tem DDL.
GRANT USAGE ON SCHEMA public TO :"app";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app";
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO :"app";
REVOKE UPDATE, DELETE, TRUNCATE ON audit_event FROM :"app";
REVOKE UPDATE, DELETE ON option_list FROM :"app";
REVOKE UPDATE ON SEQUENCE audit_event_id_seq FROM :"app";
REVOKE ALL ON _prisma_migrations FROM :"app";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
