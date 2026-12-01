-- Tornar CPF obrigatório na tabela partner_technicians
ALTER TABLE partner_technicians ALTER COLUMN cpf SET NOT NULL;
