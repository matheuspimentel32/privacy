-- Nome e e-mail do titular, necessários para responder à solicitação (ADR 0013).
-- A antiga "Referência do titular" existia para evitar os dois campos. O conteúdo dela passa para a referência da evidência.
ALTER TABLE subject_request ADD COLUMN holder_name TEXT NOT NULL DEFAULT '', ADD COLUMN holder_email TEXT NOT NULL DEFAULT '';
UPDATE subject_request SET evidence_ref = CASE WHEN evidence_ref = '' THEN holder_reference ELSE evidence_ref || ' | ' || holder_reference END WHERE holder_reference <> '';
ALTER TABLE subject_request DROP COLUMN holder_reference;
ALTER TABLE subject_request ADD CONSTRAINT request_holder_size CHECK (char_length(holder_name) <= 120 AND char_length(holder_email) <= 254);
DELETE FROM field_config WHERE module = 'requests' AND field = 'holderReference';
