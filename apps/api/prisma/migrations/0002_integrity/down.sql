-- A volta remove travas e perfis padrão. Vínculos de grupo com perfis precisam ser refeitos.
DELETE FROM group_role;
DELETE FROM role;
DELETE FROM option_list WHERE NOT EXISTS (SELECT 1 FROM option_item i WHERE i.list_key = option_list.key);
DROP SEQUENCE dpia_series_seq;
DROP INDEX sso_active_one;
DROP INDEX dpia_current_one;
ALTER TABLE subject_request DROP CONSTRAINT request_status;
ALTER TABLE dpia DROP CONSTRAINT dpia_residual, DROP CONSTRAINT dpia_axis, DROP CONSTRAINT dpia_status;
ALTER TABLE option_item DROP CONSTRAINT option_status;
ALTER TABLE activity DROP CONSTRAINT activity_size, DROP CONSTRAINT activity_status;
ALTER TABLE role_permission DROP CONSTRAINT role_level;
ALTER TABLE root_account DROP CONSTRAINT root_single;
ALTER TABLE audit_event DROP CONSTRAINT audit_result, DROP CONSTRAINT audit_severity;
DROP TRIGGER audit_event_no_truncate ON audit_event;
DROP TRIGGER audit_event_no_change ON audit_event;
DROP FUNCTION audit_event_immutable();
DROP SEQUENCE audit_event_id_seq;
