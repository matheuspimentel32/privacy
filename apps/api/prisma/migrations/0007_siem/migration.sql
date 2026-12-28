-- Destino do SIEM. Uma única linha; a chave de acesso fica cifrada e nunca volta para a tela.
CREATE TABLE siem_config (
    id INTEGER NOT NULL DEFAULT 1,
    target TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT false,
    host TEXT NOT NULL DEFAULT '',
    port INTEGER NOT NULL DEFAULT 6514,
    url TEXT NOT NULL DEFAULT '',
    format TEXT NOT NULL,
    framing TEXT NOT NULL DEFAULT 'LF',
    header_name TEXT NOT NULL DEFAULT '',
    ca TEXT NOT NULL DEFAULT '',
    secrets TEXT,
    failing BOOLEAN NOT NULL DEFAULT false,
    last_delivery_at TIMESTAMPTZ(3),
    last_error_at TIMESTAMPTZ(3),
    last_error TEXT,
    lease_until TIMESTAMPTZ(3),
    version INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ(3) NOT NULL,
    updated_by INTEGER,
    CONSTRAINT siem_config_pkey PRIMARY KEY (id),
    CONSTRAINT siem_config_single CHECK (id = 1)
);
CREATE INDEX siem_outbox_pending ON siem_outbox (event_id) WHERE delivered_at IS NULL;
-- O antigo indicador fixo "desligado" deixa de existir: a situação passa a ser a da tabela acima.
UPDATE parameter SET value = value - 'siemEnabled' WHERE key = 'audit';
