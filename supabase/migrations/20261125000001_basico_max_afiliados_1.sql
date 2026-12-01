/*
 * Plano Básico: max_afiliados_per_ficha de 2 para 1.
 * (Titular + 1 afiliado por ficha/serviço.)
 *
 * Aplicado também direto no banco de produção em 25/11/2026 via service_role.
 */
UPDATE public.partner_plans
   SET max_afiliados_per_ficha = 1,
       updated_at = now()
 WHERE slug = 'basico'
   AND max_afiliados_per_ficha <> 1;
