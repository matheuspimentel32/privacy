-- A versão anterior não conhece rascunho nem vínculo. Rascunhos e cancelados, nunca enviados, são apagados: exporte a cópia completa antes.
-- Os DPIAs enviados e aprovados continuam, com o departamento da atividade.
UPDATE dpia d SET department_id = p.department_id FROM activity a JOIN process p ON p.id = a.process_id WHERE a.id = d.activity_id;
DELETE FROM custom_value WHERE entity_type = 'dpia' AND entity_id IN (SELECT id FROM dpia WHERE status IN ('DRAFT', 'CANCELED'));
DELETE FROM dpia WHERE status IN ('DRAFT', 'CANCELED');
DELETE FROM dpia_decision WHERE decision IN ('CREATED', 'LINKED', 'CANCELED', 'REPLACED');
DROP INDEX dpia_activity_one;
ALTER TABLE dpia DROP CONSTRAINT dpia_complete, DROP CONSTRAINT dpia_status;
ALTER TABLE dpia ADD CONSTRAINT dpia_status CHECK (status IN ('PENDING', 'APPROVED', 'RETURNED'));
ALTER TABLE dpia DROP COLUMN activity_id, DROP COLUMN source,
  ALTER COLUMN start_date SET NOT NULL,
  ALTER COLUMN inherent_p SET NOT NULL, ALTER COLUMN inherent_i SET NOT NULL,
  ALTER COLUMN residual_p SET NOT NULL, ALTER COLUMN residual_i SET NOT NULL,
  ALTER COLUMN submitted_at SET NOT NULL, ALTER COLUMN submitted_at SET DEFAULT CURRENT_TIMESTAMP;
