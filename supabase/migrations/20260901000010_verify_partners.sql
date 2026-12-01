-- Verificar se a tabela partners existe
SELECT EXISTS (
  SELECT FROM information_schema.tables 
  WHERE table_schema = 'public' 
  AND table_name = 'partners'
) AS tabela_existe;

-- Verificar colunas da tabela partners
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'partners'
ORDER BY ordinal_position;

-- Verificar RLS da tabela partners
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class
WHERE relname = 'partners';

-- Verificar policies da tabela partners
SELECT policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE tablename = 'partners';

-- Verificar se is_admin() existe
SELECT EXISTS (
  SELECT 1 FROM pg_proc WHERE proname = 'is_admin'
) AS funcao_is_admin_existe;

-- Verificar dados na tabela partners
SELECT COUNT(*) AS total_parceiros FROM partners;

-- Listar todos os parceiros
SELECT * FROM partners;
