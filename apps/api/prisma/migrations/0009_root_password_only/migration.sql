-- A conta root entra só com usuário e senha (ADR 0007). A sessão parada no cadastro do autenticador é encerrada.
DELETE FROM session WHERE kind = 'root' AND stage = 'TOTP';
ALTER TABLE root_account DROP COLUMN totp_secret, DROP COLUMN totp_last_step;
