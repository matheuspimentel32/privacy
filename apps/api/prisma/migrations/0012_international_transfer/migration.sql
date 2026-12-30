-- Transferência internacional no inventário: garantia por país, contrato e países reconhecidos pela ANPD (ADR 0021).
-- Nenhuma atividade muda. As que já têm local fora do Brasil aparecem como pendência, calculada na leitura.
CREATE TABLE activity_transfer (
  activity_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  mechanism TEXT NOT NULL,
  contract_ref TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  CONSTRAINT activity_transfer_pkey PRIMARY KEY (activity_id, item_id),
  CONSTRAINT activity_transfer_mechanism CHECK (mechanism IN ('RECOGNIZED', 'STANDARD_CLAUSES', 'SPECIFIC_CLAUSES', 'GROUP_RULES', 'CONSENT', 'OTHER', 'UNKNOWN')),
  CONSTRAINT activity_transfer_contract CHECK (mechanism NOT IN ('STANDARD_CLAUSES', 'SPECIFIC_CLAUSES', 'GROUP_RULES') OR contract_ref <> ''),
  CONSTRAINT activity_transfer_explanation CHECK (mechanism <> 'OTHER' OR length(explanation) >= 20)
);
ALTER TABLE activity_transfer ADD CONSTRAINT activity_transfer_activity_id_fkey FOREIGN KEY (activity_id) REFERENCES activity (id) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE activity_transfer ADD CONSTRAINT activity_transfer_item_id_fkey FOREIGN KEY (item_id) REFERENCES option_item (id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX activity_transfer_item_id_idx ON activity_transfer (item_id);
-- Reconhecimento pela ANPD: norma e data andam juntas e valem só para país.
ALTER TABLE option_item ADD COLUMN recognition TEXT NOT NULL DEFAULT '', ADD COLUMN recognized_on DATE;
ALTER TABLE option_item ADD CONSTRAINT option_item_recognition CHECK ((recognition = '') = (recognized_on IS NULL) AND (recognition = '' OR list_key = 'locations'));
-- O que o DPIA recebeu da atividade, em JSON. Vazio nos DPIAs anteriores.
ALTER TABLE dpia ADD COLUMN transfers TEXT;
