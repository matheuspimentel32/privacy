-- Atributos pedidos pelo OWASP Logging Cheat Sheet: resposta HTTP, versão da aplicação e instância.
-- Ficam nulos nos eventos antigos, que mantêm o código de integridade original.
ALTER TABLE audit_event ADD COLUMN http_status INTEGER, ADD COLUMN app_version TEXT, ADD COLUMN host TEXT;
CREATE INDEX audit_event_action_timestamp_utc_idx ON audit_event (action, timestamp_utc);
