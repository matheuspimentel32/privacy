-- As colunas voltam vazias: a versão anterior pede um novo cadastro do autenticador na próxima entrada da root.
ALTER TABLE root_account ADD COLUMN totp_secret TEXT, ADD COLUMN totp_last_step BIGINT;
