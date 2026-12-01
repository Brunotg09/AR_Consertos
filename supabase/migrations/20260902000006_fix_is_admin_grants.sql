-- Fix: Ensure is_admin() is callable by anon and authenticated
-- RLS policies on public tables (products, services) use is_admin()
-- The function already returns false for null auth.uid(), so it's safe

GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO service_role;
