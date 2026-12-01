-- Security fix: Restrict clientes SELECT to admins only
-- The existing "select_all_clientes" policy allows any authenticated user
-- to read all client PII (names, phones, emails, CPFs).
-- We drop it and rely on the "admin_select_all_clientes" policy instead.
-- Users can still see their own linked clients via the app's Supabase queries
-- which filter by user_id in the application layer.

DROP POLICY IF EXISTS "select_all_clientes" ON public.clientes;