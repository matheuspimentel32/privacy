-- A volta apaga o nome e o e-mail dos titulares. O texto da antiga referência continua na referência da evidência.
ALTER TABLE subject_request DROP CONSTRAINT request_holder_size;
ALTER TABLE subject_request DROP COLUMN holder_email, DROP COLUMN holder_name, ADD COLUMN holder_reference TEXT NOT NULL DEFAULT '';
ALTER TABLE subject_request ALTER COLUMN holder_reference DROP DEFAULT;
