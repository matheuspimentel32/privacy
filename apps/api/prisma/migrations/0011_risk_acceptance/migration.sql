-- Análise de GRC e aceite formal de risco (ADR 0020).
ALTER TABLE role ADD COLUMN analyze_risk BOOLEAN NOT NULL DEFAULT false, ADD COLUMN accept_risk BOOLEAN NOT NULL DEFAULT false;
-- Grupos da última entrada: mostram quem pode aceitar o risco de cada departamento.
ALTER TABLE app_user ADD COLUMN groups TEXT[] NOT NULL DEFAULT '{}';
UPDATE app_user u SET groups = s.groups FROM (SELECT DISTINCT ON (user_id) user_id, groups FROM session WHERE kind = 'sso' ORDER BY user_id, created_at DESC) s WHERE s.user_id = u.id;

ALTER TABLE dpia DROP CONSTRAINT dpia_status;
ALTER TABLE dpia ADD CONSTRAINT dpia_status CHECK (status IN ('DRAFT', 'CANCELED', 'PENDING', 'RISK_ANALYSIS', 'RISK_ACCEPTANCE', 'APPROVED', 'ACCEPTED', 'RETURNED'));
ALTER TABLE dpia_decision ADD COLUMN conditions TEXT NOT NULL DEFAULT '', ADD COLUMN reassess_on DATE,
  ADD CONSTRAINT dpia_acceptance CHECK (decision <> 'RISK_ACCEPTED' OR (reassess_on IS NOT NULL AND opinion <> '' AND actor_id IS NOT NULL));
CREATE UNIQUE INDEX dpia_acceptance_one ON dpia_decision (dpia_id) WHERE decision = 'RISK_ACCEPTED';

-- O aceite não é editado nem excluído. A única exceção é a restauração de uma cópia completa, que troca todos os registros.
CREATE FUNCTION dpia_acceptance_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('csd.restore', true) = 'on' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'risk acceptance is immutable' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER dpia_acceptance_no_change BEFORE UPDATE OR DELETE ON dpia_decision FOR EACH ROW WHEN (OLD.decision = 'RISK_ACCEPTED') EXECUTE FUNCTION dpia_acceptance_immutable();

INSERT INTO role (key, name, analyze_risk, updated_at) VALUES ('risk', 'Riscos (GRC)', true, now());
INSERT INTO role_permission (role_id, module, level)
SELECT r.id, m.module, m.level FROM role r CROSS JOIN (VALUES ('dashboard', 1), ('inventory', 1), ('lookup', 1), ('dpia', 1), ('requests', 0), ('admin', 0), ('audit', 0)) AS m(module, level) WHERE r.key = 'risk';
