import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import {
  getPartnerId,
  ok,
  badRequest,
  serverError,
  WarrantyTemplateSchema,
  zodErrorMessage,
} from "@/lib/partner-api-helpers";
import { getEffectivePartnerPlan } from "@/lib/partner-plan";
import { sanitizeText } from "@/lib/security";

const DEFAULT_TEMPLATE = {
  company_name: "AR Consertos",
  company_cnpj: "",
  company_phone: "",
  company_email: "",
  company_address: "",
  warranty_title: "TERMO DE GARANTIA",
  warranty_intro:
    "Esta garantia cobre defeitos de fabricação e mão de obra pelo prazo indicado abaixo, contados da data de conclusão do serviço.",
  warranty_terms:
    "1. A garantia é válida por 90 dias a partir da data do serviço.\n2. Não cobre danos por mau uso, acidentes, quedas, contato com água ou alterações por terceiros.\n3. A garantia é intransferível e válida mediante apresentação deste termo.",
  warranty_exclusions:
    "Não estão cobertos: danos por mau uso, queda, água, alterações no equipamento por terceiros ou fenômenos da natureza.",
  footer_text: "AR Consertos - Qualidade e Confiança",
  validity_days: 90,
  primary_color: "#C9A84C",
  secondary_color: "#E30613",
  show_qr_code: true,
};

/**
 * GET /api/partner/warranty/template
 * Retorna o template de garantia do parceiro (cria padrão se não existir).
 */
export async function GET(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const { data, error: queryError } = await admin
      .from("partner_warranty_templates")
      .select("*")
      .eq("partner_id", partnerId)
      .maybeSingle();

    if (queryError) throw queryError;

    if (!data) {
      const { data: created, error: createError } = await admin
        .from("partner_warranty_templates")
        .insert({ partner_id: partnerId, ...DEFAULT_TEMPLATE })
        .select("*")
        .single();

      if (createError) throw createError;
      return ok(created);
    }

    return ok(data);
  } catch (err) {
    return serverError("Não foi possível buscar o template de garantia", err);
  }
}

/**
 * PATCH /api/partner/warranty/template
 * Atualiza o template. Recurso do plano Premium/Cortesia.
 */
export async function PATCH(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const effective = await getEffectivePartnerPlan(admin, partnerId!);
    if (!effective.limits.allowsPhotos) {
      return badRequest(
        "Seu plano não permite personalizar a garantia. Faça upgrade para Premium ou Cortesia."
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = WarrantyTemplateSchema.safeParse(body);
    if (!parsed.success) {
      return badRequest("Dados inválidos", zodErrorMessage(parsed.error));
    }
    // Sanitiza todos os inputs de texto (XSS prevention)
    const sanitized = Object.fromEntries(
      Object.entries(parsed.data)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [
          k,
          typeof v === "string"
            ? sanitizeText(
                v,
                k === "warranty_terms" ||
                  k === "warranty_intro" ||
                  k === "warranty_exclusions"
                  ? 5000
                  : 500
              )
            : v,
        ])
    );

    const { data, error: updateError } = await admin
      .from("partner_warranty_templates")
      .upsert(
        {
          partner_id: partnerId,
          ...sanitized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "partner_id" }
      )
      .select("*")
      .single();

    if (updateError) throw updateError;

    return ok(data);
  } catch (err) {
    return serverError("Não foi possível atualizar o template de garantia", err);
  }
}
