-- Corrige `delete_order_with_items` (e qualquer outra função que chame
-- `is_admin()` herdando um search_path restrito).
--
-- Problema: `delete_order_with_items` é criada com `SET search_path = ''` e
-- chama `public.is_admin()`. Como `is_admin()` referenciava `user_roles` e
-- `user_private` SEM schema, herdando o search_path vazio o Postgres falhava
-- com:  relation "user_roles" does not exist
-- (Reproduzido: chamar a RPC em um pedido existente retorna HTTP 404 com esse
-- erro; em um id inexistente ela nem chega nessa linha e retorna "Pedido não
-- encontrado", por isso o bug passava despercebido.)
--
-- Correção: qualificar as tabelas com `public.`. Nomes totalmente qualificados
-- funcionam com qualquer search_path, e no caminho normal (search_path padrão,
-- que já inclui `public`) o comportamento é idêntico — mudança de risco zero.

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid()
    AND role = 'admin'
  ) OR EXISTS (
    SELECT 1 FROM public.user_private
    WHERE id = auth.uid()
    AND email IN ('bruno2004antoniotg@gmail.com', 'anthony.rudyson@gmail.com')
  );
$$;
