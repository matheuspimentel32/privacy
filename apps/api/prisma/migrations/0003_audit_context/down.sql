-- A volta perde os três atributos. Os eventos gravados com eles deixam de conferir na verificação da cadeia:
-- antes de voltar, exporte a trilha. A cópia diária com Object Lock mantém o conteúdo completo.
DROP INDEX audit_event_action_timestamp_utc_idx;
ALTER TABLE audit_event DROP COLUMN host, DROP COLUMN app_version, DROP COLUMN http_status;
