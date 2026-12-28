-- Regras que o esquema do Prisma não expressa: trilha imutável, faixas válidas e dados de sistema.

CREATE SEQUENCE audit_event_id_seq AS BIGINT OWNED BY audit_event.id;

CREATE FUNCTION audit_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_event is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER audit_event_no_change BEFORE UPDATE OR DELETE ON audit_event FOR EACH ROW EXECUTE FUNCTION audit_event_immutable();
CREATE TRIGGER audit_event_no_truncate BEFORE TRUNCATE ON audit_event FOR EACH STATEMENT EXECUTE FUNCTION audit_event_immutable();

ALTER TABLE audit_event ADD CONSTRAINT audit_severity CHECK (severity BETWEEN 1 AND 10),
  ADD CONSTRAINT audit_result CHECK (result IN ('success', 'denied', 'error'));
ALTER TABLE root_account ADD CONSTRAINT root_single CHECK (id = 1);
ALTER TABLE role_permission ADD CONSTRAINT role_level CHECK (level BETWEEN 0 AND 2);
ALTER TABLE activity ADD CONSTRAINT activity_status CHECK (status IN ('PENDING', 'REVIEWED', 'RETURNED')),
  ADD CONSTRAINT activity_size CHECK (char_length(name) <= 80 AND char_length(description) <= 160);
ALTER TABLE option_item ADD CONSTRAINT option_status CHECK (status IN ('OFFICIAL', 'SUGGESTED'));
ALTER TABLE dpia ADD CONSTRAINT dpia_status CHECK (status IN ('PENDING', 'APPROVED', 'RETURNED')),
  ADD CONSTRAINT dpia_axis CHECK (inherent_p BETWEEN 1 AND 5 AND inherent_i BETWEEN 1 AND 5 AND residual_p BETWEEN 1 AND 5 AND residual_i BETWEEN 1 AND 5),
  ADD CONSTRAINT dpia_residual CHECK (residual_p <= inherent_p AND residual_i <= inherent_i);
ALTER TABLE subject_request ADD CONSTRAINT request_status CHECK (status IN ('RECEIVED', 'IN_ANALYSIS', 'ANSWERED', 'CLOSED'));
-- Uma única versão atual por série de DPIA e um único SSO ativo.
CREATE UNIQUE INDEX dpia_current_one ON dpia (series_id) WHERE current;
CREATE UNIQUE INDEX sso_active_one ON sso_config (status) WHERE status IN ('ACTIVE', 'DRAFT');
CREATE SEQUENCE dpia_series_seq AS INTEGER;

INSERT INTO option_list (key) VALUES ('personalData'), ('sensitiveData'), ('subjects'), ('purposes'), ('legalBases'), ('sources'),
  ('systems'), ('sharing'), ('controls'), ('locations'), ('accessMeans'), ('nonEssentialReasons'), ('retentionInventory'),
  ('retentionDpia'), ('volumes'), ('risks'), ('impacts'), ('requestNatures'), ('requestChannels');

-- Perfis padrão da seção 6. Podem ser alterados na Administração, exceto as travas aplicadas no servidor.
INSERT INTO role (key, name, department_scoped, review_inventory, approve_dpia, export, updated_at) VALUES
  ('admin', 'Administrador', false, false, false, true, now()),
  ('dpo', 'Encarregado (DPO)', false, true, true, true, now()),
  ('cgdp', 'Membro do CGDP', false, true, false, true, now()),
  ('staff', 'Colaborador', true, false, false, false, now()),
  ('auditor', 'Auditor', false, false, false, true, now());
INSERT INTO role_permission (role_id, module, level)
SELECT r.id, m.module, m.levels[array_position(ARRAY['admin', 'dpo', 'cgdp', 'staff', 'auditor'], r.key)]
FROM role r CROSS JOIN (VALUES
  ('dashboard', ARRAY[2, 2, 2, 0, 1]), ('inventory', ARRAY[2, 2, 2, 2, 1]), ('lookup', ARRAY[2, 2, 2, 1, 1]), ('dpia', ARRAY[2, 2, 2, 2, 1]),
  ('requests', ARRAY[2, 2, 1, 0, 1]), ('admin', ARRAY[2, 0, 0, 0, 0]), ('audit', ARRAY[1, 1, 0, 0, 1])) AS m(module, levels);
