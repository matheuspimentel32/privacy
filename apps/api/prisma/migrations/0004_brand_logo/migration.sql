-- Logotipo enviado pela Administração. Uma única linha; sem ela, a tela mostra o texto "CSD BR".
CREATE TABLE brand_logo (
    id INTEGER NOT NULL DEFAULT 1,
    content BYTEA NOT NULL,
    sha256 TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    dark BOOLEAN NOT NULL DEFAULT false,
    updated_at TIMESTAMPTZ(3) NOT NULL,
    updated_by INTEGER,
    CONSTRAINT brand_logo_pkey PRIMARY KEY (id),
    CONSTRAINT brand_logo_single CHECK (id = 1),
    CONSTRAINT brand_logo_size CHECK (octet_length(content) <= 1048576 AND width BETWEEN 16 AND 2000 AND height BETWEEN 16 AND 1000)
);
