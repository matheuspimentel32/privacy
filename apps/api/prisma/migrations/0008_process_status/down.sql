-- A volta perde só a marca de sugestão: todo processo volta a valer como oficial. Nenhum processo é apagado.
ALTER TABLE process DROP CONSTRAINT process_status;
ALTER TABLE process DROP COLUMN status;
