import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  getPartnerId,
  created,
  badRequest,
  serverError,
  FichaCreateSchema,
  zodErrorMessage,
} from "@/lib/partner-api-helpers";
import { sanitizeServiceForm } from "@/lib/security";

/**
 * GET /api/partner/fichas
 * Lista fichas do parceiro logado com filtros e paginação.
 * query: status?, search?, page?, limit?
 */
export async function GET(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const params = req.nextUrl.searchParams;
    const status = params.get("status") ?? undefined;
    const search = params.get("search")?.trim() ?? undefined;
    const page = Math.max(1, parseInt(params.get("page") ?? "1", 10));
    const limit = Math.min(50, Math.max(1, parseInt(params.get("limit") ?? "20", 10)));
    const offset = (page - 1) * limit;

    let query = admin
      .from("partner_fichas")
      .select(
        `
        *,
        partner_clients!client_id ( id, full_name, phone, email, cpf )
      `,
        { count: "exact" }
      )
      .eq("partner_id", partnerId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (status) query = query.eq("status", status);
    if (search) {
      query = query.or(
        `client_name.ilike.%${search}%,client_phone.ilike.%${search}%,equipment_model.ilike.%${search}%,description.ilike.%${search}%`
      );
    }

    const { data, error: queryError, count } = await query;
    if (queryError) throw queryError;

    return Response.json({
      fichas: data ?? [],
      pagination: {
        page,
        limit,
        total: count ?? 0,
        totalPages: Math.ceil((count ?? 0) / limit),
      },
    });
  } catch (err) {
    return serverError("Não foi possível listar as fichas", err);
  }
}

/**
 * POST /api/partner/fichas
 * Cria uma nova ficha (OS do parceiro).
 * Body validado por FichaCreateSchema.
 * Triggers no banco: check_ficha_limit.
 * Se cliente novo → upsert em partner_clients.
 */
export async function POST(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const parsed = FichaCreateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Dados inválidos", zodErrorMessage(parsed.error));
    }
    // Sanitiza todos os inputs (XSS, injection, etc.)
    const input = sanitizeServiceForm(parsed.data);

    // Upsert cliente (se cpf/phone informado)
    let clientId: string | null = null;
    if (input.client_cpf || input.client_phone) {
      const { data: existingClient } = await admin
        .from("partner_clients")
        .select("id")
        .eq("partner_id", partnerId)
        .or(
          input.client_cpf
            ? `cpf.eq.${input.client_cpf}`
            : `phone.eq.${input.client_phone}`
        )
        .maybeSingle();

      if (existingClient) {
        clientId = existingClient.id;
        await admin
          .from("partner_clients")
          .update({
            full_name: input.client_name,
            phone: input.client_phone,
            email: input.client_email || null,
            cpf: input.client_cpf || null,
            address: input.client_address ?? null,
            notes: input.notes || null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", clientId);
      } else {
        const { data: newClient, error: clientError } = await admin
          .from("partner_clients")
          .insert({
            partner_id: partnerId,
            full_name: input.client_name,
            phone: input.client_phone,
            email: input.client_email || null,
            cpf: input.client_cpf || null,
            address: input.client_address ?? null,
            notes: input.notes || null,
          })
          .select("id")
          .single();
        if (clientError) throw clientError;
        clientId = newClient.id;
      }
    }

    // Cria a ficha
    const { data: ficha, error: fichaError } = await admin
      .from("partner_fichas")
      .insert({
        partner_id: partnerId,
        client_id: clientId,
        status: "aberta",
        client_name: input.client_name,
        client_phone: input.client_phone,
        client_email: input.client_email || null,
        client_cpf: input.client_cpf || null,
        client_address: input.client_address ?? null,
        equipment_type: input.equipment_type,
        equipment_brand: input.equipment_brand,
        equipment_model: input.equipment_model,
        equipment_serial: input.equipment_serial || null,
        description: input.description,
        scheduled_date: input.scheduled_date || null,
        notes: input.notes || null,
        // Compatibilidade com as colunas legadas
        address: typeof input.client_address === "object" && input.client_address
          ? [
              (input.client_address as Record<string, unknown>).street,
              (input.client_address as Record<string, unknown>).neighborhood,
              (input.client_address as Record<string, unknown>).city_state,
            ]
              .filter(Boolean)
              .join(", ")
          : null,
        equipment: input.equipment_type,
      })
      .select("*")
      .single();

    if (fichaError) {
      // Tratamento amigável dos erros de trigger
      if (fichaError.code === "23514" && fichaError.message?.includes("fichas ativas")) {
        return badRequest(fichaError.message);
      }
      throw fichaError;
    }

    // Notificação de ficha criada
    await admin.from("partner_notifications").insert({
      partner_id: partnerId,
      type: "ficha_created",
      title: "Nova ficha criada",
      message: `Ficha ${ficha.id} para ${ficha.client_name} foi aberta.`,
      data: { ficha_id: ficha.id },
    });

    return created(ficha);
  } catch (err) {
    return serverError("Não foi possível criar a ficha", err);
  }
}