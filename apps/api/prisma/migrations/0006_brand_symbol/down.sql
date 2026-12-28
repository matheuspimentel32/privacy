-- A volta apaga o símbolo. O logotipo completo continua, e o menu volta a usá-lo.
DELETE FROM brand_logo WHERE id = 2;
ALTER TABLE brand_logo DROP CONSTRAINT brand_logo_slot;
ALTER TABLE brand_logo ADD CONSTRAINT brand_logo_single CHECK (id = 1);
