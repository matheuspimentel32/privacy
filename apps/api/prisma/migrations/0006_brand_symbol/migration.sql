-- Segundo espaço da identidade visual: 1 é o logotipo completo, 2 é o símbolo, usado no menu e na aba do navegador.
ALTER TABLE brand_logo DROP CONSTRAINT brand_logo_single;
ALTER TABLE brand_logo ADD CONSTRAINT brand_logo_slot CHECK (id IN (1, 2));
