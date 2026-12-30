-- A versão anterior não conhece análise nem aceite de risco. Pareceres de GRC e aceites são apagados: exporte a cópia completa antes.
-- DPIA com risco aceito volta como aprovado. O que esperava análise ou aceite volta para a aprovação do Encarregado.
DROP TRIGGER dpia_acceptance_no_change ON dpia_decision;
DROP FUNCTION dpia_acceptance_immutable();
UPDATE dpia SET status = 'APPROVED' WHERE status = 'ACCEPTED';
UPDATE dpia SET status = 'PENDING' WHERE status IN ('RISK_ANALYSIS', 'RISK_ACCEPTANCE');
DELETE FROM dpia_decision WHERE decision IN ('RISK_FAVORABLE', 'RISK_UNFAVORABLE', 'RISK_ACCEPTED', 'RISK_REFUSED');
DROP INDEX dpia_acceptance_one;
ALTER TABLE dpia_decision DROP CONSTRAINT dpia_acceptance, DROP COLUMN conditions, DROP COLUMN reassess_on;
ALTER TABLE dpia DROP CONSTRAINT dpia_status;
ALTER TABLE dpia ADD CONSTRAINT dpia_status CHECK (status IN ('DRAFT', 'CANCELED', 'PENDING', 'APPROVED', 'RETURNED'));
DELETE FROM parameter WHERE key = 'risk';
DELETE FROM group_role WHERE role_id IN (SELECT id FROM role WHERE key = 'risk');
DELETE FROM role_permission WHERE role_id IN (SELECT id FROM role WHERE key = 'risk');
DELETE FROM role WHERE key = 'risk';
ALTER TABLE app_user DROP COLUMN groups;
ALTER TABLE role DROP COLUMN analyze_risk, DROP COLUMN accept_risk;
