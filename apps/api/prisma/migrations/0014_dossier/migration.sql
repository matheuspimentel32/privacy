-- Dossiê em PDF: só número, código de conferência, quem gerou e quando (ADR 0023). O arquivo segue a validade das exportações.
CREATE TABLE dossier (
  id SERIAL PRIMARY KEY,
  sha256 TEXT CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  created_by INTEGER,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX dossier_sha256_key ON dossier (sha256);
ALTER TABLE export_file ADD COLUMN dossier_id INTEGER;
