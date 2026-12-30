-- A versão anterior não conhece a garantia da transferência. Países e atividades continuam; garantias, contratos e reconhecimentos são apagados: exporte a cópia completa antes.
ALTER TABLE dpia DROP COLUMN transfers;
ALTER TABLE option_item DROP CONSTRAINT option_item_recognition, DROP COLUMN recognition, DROP COLUMN recognized_on;
DROP TABLE activity_transfer;
DELETE FROM field_config WHERE module = 'inventory' AND (field LIKE 'transfer%' OR field LIKE 'mechanism.%');
UPDATE parameter SET value = value - 'transferUnknown' WHERE key = 'notifications';
