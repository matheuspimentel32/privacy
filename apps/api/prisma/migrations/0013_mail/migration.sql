-- Avisos por e-mail: configuração, fila e o que cada pessoa já recebeu (ADR 0022). Nenhum registro existente muda.
CREATE TABLE mail_config (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  sender TEXT NOT NULL DEFAULT '',
  tenant_id TEXT NOT NULL DEFAULT '',
  client_id TEXT NOT NULL DEFAULT '',
  domains TEXT[] NOT NULL DEFAULT '{}',
  types TEXT[] NOT NULL DEFAULT '{}',
  digest_day DATE,
  scanned_at TIMESTAMPTZ(3),
  version INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ(3) NOT NULL,
  updated_by INTEGER
);
CREATE TABLE mail_message (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('NOTICE', 'DIGEST', 'TEST')),
  status TEXT NOT NULL CHECK (status IN ('QUEUED', 'SENDING', 'SENT', 'SIMULATED', 'FAILED', 'REFUSED', 'CANCELED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TIMESTAMPTZ(3),
  error TEXT,
  -- Só no envio simulado, para a tela de conferência.
  subject TEXT,
  body TEXT
);
CREATE INDEX mail_message_status_next_try_at_idx ON mail_message (status, next_try_at);
-- A chave impede repetir o mesmo aviso, também depois de reiniciar.
CREATE TABLE mail_item (
  user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  message_id INTEGER,
  type TEXT NOT NULL,
  ref TEXT NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, key)
);
ALTER TABLE mail_item ADD CONSTRAINT mail_item_message_id_fkey FOREIGN KEY (message_id) REFERENCES mail_message (id) ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX mail_item_message_id_idx ON mail_item (message_id);
