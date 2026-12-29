-- Processo criado por quem não administra entra como sugestão. Os que já existem continuam oficiais.
ALTER TABLE process ADD COLUMN status TEXT NOT NULL DEFAULT 'OFFICIAL';
ALTER TABLE process ADD CONSTRAINT process_status CHECK (status IN ('OFFICIAL', 'SUGGESTED'));
