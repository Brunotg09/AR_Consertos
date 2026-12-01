import { createServerSupabase } from "@/lib/supabase-server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { shouldRequireTwoFaChallenge } from "@/lib/two-fa";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

/**
 * Exige que a sessão tenha concluído o desafio em duas etapas.
 *
 * Por que existe: o `matcher` do middleware exclui `api/`, então rotas de
 * API nunca passam pelas checagens de página. Sem isto, uma sessão logada
 * mas sem concluir o 2FA continuava operando por API.
 *
 * Falha fechado: erro de autenticação ou de leitura do perfil nega.
 */
export async function requireVerified2FA(): Promise<
  { ok: true } | { ok: false; error: NextResponse }
> {
  const supabase = createServerSupabase();
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      ok: false,
      error: NextResponse.json({ error: "Não autenticado" }, { status: 401 }),
    };
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("email_2fa_enabled, two_fa_verified_at")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError || !profile) {
    return {
      ok: false,
      error: NextResponse.json(
        { error: "Não foi possível validar a sessão" },
        { status: 403 }
      ),
    };
  }

  if (shouldRequireTwoFaChallenge(profile)) {
    return {
      ok: false,
      error: NextResponse.json(
        { error: "Verificação em duas etapas pendente" },
        { status: 403 }
      ),
    };
  }

  return { ok: true };
}

/** Pega o parceiro do usuário autenticado (usa service_role para contornar RLS na leitura). */
export async function getPartnerId(): Promise<{ partnerId: string | null; error?: NextResponse }> {
  const supabase = createServerSupabase();
  const { data: { user }, error: authError } = await supabase.auth.getUser();

  if (authError || !user) {
    return { partnerId: null, error: NextResponse.json({ error: "Não autenticado" }, { status: 401 }) };
  }

  // Ponto único das rotas de parceiro: aplica o desafio 2FA aqui.
  const twoFa = await requireVerified2FA();
  if (!twoFa.ok) {
    return { partnerId: null, error: twoFa.error };
  }

  const admin = createAdminSupabase();
  if (!admin) {
    return { partnerId: null, error: NextResponse.json({ error: "Serviço indisponível" }, { status: 500 }) };
  }

  const { data: partner, error } = await admin
    .from("partners")
    .select("id")
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();

  if (error) {
    return { partnerId: null, error: NextResponse.json({ error: "Erro ao validar parceiro" }, { status: 500 }) };
  }

  if (!partner) {
    return { partnerId: null, error: NextResponse.json({ error: "Parceiro não encontrado ou inativo" }, { status: 404 }) };
  }

  return { partnerId: partner.id };
}

/** Valida se é admin (usa RPC is_admin). */
export async function requireAdmin(): Promise<{ isAdmin: boolean; error?: NextResponse }> {
  const supabase = createServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return { isAdmin: false, error: NextResponse.json({ error: "Não autenticado" }, { status: 401 }) };
  }

  const { data: isAdmin, error } = await supabase.rpc("is_admin");
  if (error || isAdmin !== true) {
    return { isAdmin: false, error: NextResponse.json({ error: "Acesso restrito a administradores" }, { status: 403 }) };
  }

  return { isAdmin: true };
}

/** Helper de resposta padronizado. */
export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, { status: 200, ...init });
}

export function created<T>(data: T) {
  return NextResponse.json(data, { status: 201 });
}

export function badRequest(message: string, details?: unknown) {
  return NextResponse.json({ error: message, details }, { status: 400 });
}

export function notFound(message = "Não encontrado") {
  return NextResponse.json({ error: message }, { status: 404 });
}

export function serverError(message = "Erro interno do servidor", err?: unknown) {
  console.error(message, err);
  return NextResponse.json({ error: message }, { status: 500 });
}

/** Schemas Zod reutilizáveis. */
/** Data/hora aceita datetime-local (ex.: 2026-11-24T10:00) e ISO completo. */
const DateTimeString = z.string().min(1, "Data inválida");

export const FichaCreateSchema = z.object({
  client_name: z.string().min(2, "Nome do cliente obrigatório"),
  client_phone: z.string().min(8, "Telefone inválido"),
  client_email: z.string().email("E-mail inválido").nullish().or(z.literal("")),
  client_cpf: z
    .string()
    .regex(/^\d{11}$/, "CPF deve ter 11 dígitos")
    .nullish()
    .or(z.literal("")),
  client_address: z.record(z.unknown()).nullish(),
  equipment_type: z.string().min(1, "Tipo do equipamento obrigatório"),
  equipment_brand: z.string().min(1, "Marca obrigatória"),
  equipment_model: z.string().min(1, "Modelo obrigatório"),
  equipment_serial: z.string().nullish(),
  description: z.string().min(10, "Descrição muito curta"),
  scheduled_date: DateTimeString.nullish(),
  notes: z.string().nullish(),
});

export const FichaUpdateSchema = z.object({
  client_name: z.string().min(2).optional(),
  client_phone: z.string().min(8).optional(),
  client_email: z.string().email().nullish(),
  client_cpf: z.string().regex(/^\d{11}$/).nullish(),
  client_address: z.record(z.unknown()).nullish(),
  equipment_type: z.string().min(1).nullish(),
  equipment_brand: z.string().min(1).nullish(),
  equipment_model: z.string().min(1).nullish(),
  equipment_serial: z.string().nullish(),
  description: z.string().min(10).nullish(),
  scheduled_date: DateTimeString.nullish(),
  notes: z.string().nullish(),
  status: z.enum(["aberta", "agendada", "em_andamento", "concluida", "cancelada"]).optional(),
});

export const ClientCreateSchema = z.object({
  name: z.string().min(2),
  phone: z.string().min(8),
  email: z.string().email().nullish().or(z.literal("")),
  cpf: z.string().regex(/^\d{11}$/).nullish().or(z.literal("")),
  address: z.record(z.unknown()).nullish(),
  notes: z.string().nullish(),
});

export const ClientUpdateSchema = ClientCreateSchema.partial();

/**
 * Metas & economia. Aceita os nomes novos (schema real do banco) e os
 * antigos (compatibilidade com telas/payloads já existentes).
 */
export const GoalsUpdateSchema = z
  .object({
    revenue_target: z.number().min(0).optional(),
    savings_mode: z.enum(["percentage", "fixed"]).optional(),
    savings_value: z.number().min(0).optional(),
    auto_savings: z.boolean().optional(),
    // aliases legados
    target_revenue: z.number().min(0).optional(),
    savings_percentage: z.number().min(0).max(100).optional(),
  })
  .transform((v) => ({
    revenue_target: v.revenue_target ?? v.target_revenue,
    savings_mode: v.savings_mode ?? (v.savings_percentage != null ? "percentage" : undefined),
    savings_value: v.savings_value ?? v.savings_percentage,
    auto_savings: v.auto_savings,
  }));

/** Template de garantia — schema real de partner_warranty_templates. */
export const WarrantyTemplateSchema = z.object({
  logo_url: z.string().nullish(),
  company_name: z.string().nullish(),
  company_cnpj: z.string().nullish(),
  company_phone: z.string().nullish(),
  company_email: z.string().email().nullish().or(z.literal("")),
  company_address: z.string().nullish(),
  warranty_title: z.string().nullish(),
  warranty_intro: z.string().nullish(),
  warranty_terms: z.string().nullish(),
  warranty_exclusions: z.string().nullish(),
  footer_text: z.string().nullish(),
  validity_days: z.number().int().positive().max(3650).optional(),
  primary_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullish(),
  secondary_color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullish(),
  show_qr_code: z.boolean().optional(),
  is_active: z.boolean().optional(),
});

/** Formata erro Zod para mensagem legível. */
export function zodErrorMessage(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
}