-- DPIA ligado a uma atividade do inventário e rascunho que pode ficar incompleto (ADR 0019).
ALTER TABLE dpia
  ADD COLUMN activity_id INTEGER,
  ADD COLUMN source TEXT,
  ALTER COLUMN start_date DROP NOT NULL,
  ALTER COLUMN inherent_p DROP NOT NULL, ALTER COLUMN inherent_i DROP NOT NULL,
  ALTER COLUMN residual_p DROP NOT NULL, ALTER COLUMN residual_i DROP NOT NULL,
  ALTER COLUMN submitted_at DROP NOT NULL, ALTER COLUMN submitted_at DROP DEFAULT;
ALTER TABLE dpia ADD CONSTRAINT dpia_activity_id_fkey FOREIGN KEY (activity_id) REFERENCES activity (id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX dpia_activity_id_idx ON dpia (activity_id);
ALTER TABLE dpia DROP CONSTRAINT dpia_status;
ALTER TABLE dpia
  ADD CONSTRAINT dpia_status CHECK (status IN ('DRAFT', 'CANCELED', 'PENDING', 'APPROVED', 'RETURNED')),
  -- Só o rascunho, em aberto ou cancelado, pode ficar incompleto. E todo rascunho nasce de uma atividade.
  ADD CONSTRAINT dpia_complete CHECK (CASE WHEN status IN ('DRAFT', 'CANCELED') THEN activity_id IS NOT NULL
    ELSE start_date IS NOT NULL AND inherent_p IS NOT NULL AND inherent_i IS NOT NULL AND residual_p IS NOT NULL AND residual_i IS NOT NULL AND submitted_at IS NOT NULL END);
-- Cada atividade tem no máximo um DPIA em vigor ou em andamento.
CREATE UNIQUE INDEX dpia_activity_one ON dpia (activity_id) WHERE current AND status <> 'CANCELED';
