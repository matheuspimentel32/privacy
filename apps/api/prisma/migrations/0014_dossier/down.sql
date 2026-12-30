-- Os números e os códigos dos dossiês são apagados. Eles continuam na trilha, mas a tela de conferência deixa de existir.
ALTER TABLE export_file DROP COLUMN dossier_id;
DROP TABLE dossier;
