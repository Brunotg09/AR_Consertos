import { createAdminSupabase } from "@/lib/supabase-admin";
import { generatePartnerOSPDF } from "@/lib/generatePartnerOSPDF";
import { generateAROSPDF, type AROSData, type EmpresaInfo } from "@/lib/generateAROSPDF";
import { loadServiceOrderPdfPhotos } from "@/lib/osPdfPhotos";

/** Identidade da A.R Consertos — a mesma do PDF que o admin e o cliente já geram. */
const AR_EMPRESA = {
  nome: "A.R. Consertos",
  cnpj: "(79) 99944-6596",
  endereco: "Itabaiana/SE",
  telefone: "(79) 99944-6596",
  email: "contato@arconsertos.com.br",
  site: "www.arconsertos.com.br",
};

export type ServiceOrderOsType = "ar_consertos" | "partner" | "none";

export interface ServiceOrderOSData {
  id: string;
  category: string | null;
  client_name: string;
  client_cpf: string | null;
  client_phone: string | null;
  address: string;
  scheduled_date: string | null;
  status: string;
  total: number | null;
  commission_percentage: number | null;
  partner_value: number | null;
  os_type: string | null;
  os_generated_at: string | null;
  partner_id: string | null;
  accepted_by: string | null;
  order_id: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  payment_method: string | null;
  payment_status: string | null;
  amount_paid: number | null;
  technical_report: string | null;
  before_photos: string[] | null;
  after_photos: string[] | null;
}

export interface ServiceOrderOSResult {
  bytes: Uint8Array;
  osType: ServiceOrderOsType;
}

/**
 * Carrega a OS para geração do PDF.
 *
 * NOTA: sem embed de `partners` — service_orders tem DUAS FKs para
 * partners (partner_id e accepted_by) e o PostgREST falha com PGRST201
 * ("more than one relationship was found"). O dono é buscado à parte.
 */
export async function fetchServiceOrderOSData(
  serviceOrderId: string
): Promise<ServiceOrderOSData | null> {
  const admin = createAdminSupabase();
  if (!admin) throw new Error("Serviço indisponível");

  const { data, error } = await admin
    .from("service_orders")
    .select(
      `id, category, client_name, client_cpf, client_phone, address, scheduled_date, status,
       total, commission_percentage, partner_value, os_type, os_generated_at,
       partner_id, accepted_by, order_id, created_at, updated_at, completed_at,
       payment_method, payment_status, amount_paid,
       technical_report, before_photos, after_photos`
    )
    .eq("id", serviceOrderId)
    .maybeSingle();

  if (error) throw error;
  return (data as ServiceOrderOSData | null) ?? null;
}

/** Identifica o dono da OS (accepted_by tem precedência sobre partner_id). */
export function getServiceOrderOwnerId(so: ServiceOrderOSData): string | null {
  return so.accepted_by || so.partner_id || null;
}

/**
 * Gera o PDF da OS conforme o `os_type`:
 *  - ar_consertos → MESMO documento do admin/cliente (generateOSPDF, marca AR);
 *  - partner/none  → gerador próprio do parceiro (generatePartnerOSPDF).
 */
export async function generateServiceOrderOS(
  so: ServiceOrderOSData
): Promise<ServiceOrderOSResult> {
  const admin = createAdminSupabase();
  if (!admin) throw new Error("Serviço indisponível");

  const ownerId = getServiceOrderOwnerId(so);

  // Dados do parceiro dono (mesmo ownerId usado na autorização)
  const ownerPartner = ownerId
    ? (
        await admin
          .from("partners")
          .select("full_name, phone, email, address")
          .eq("id", ownerId)
          .maybeSingle()
      ).data
    : null;

  // Resolve tipo de OS a gerar
  const osType = (so.os_type || "ar_consertos") as ServiceOrderOsType;
  let variant: "basic" | "custom" = "basic";

  const planSlugFor = async (pid: string | null): Promise<string | null> => {
    if (!pid) return null;
    const { data: planData } = await admin
      .from("partner_subscriptions")
      .select("plan:partner_plans!inner(slug)")
      .eq("partner_id", pid)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!planData) return null;
    const planArr = Array.isArray(planData.plan) ? planData.plan : [];
    return planArr[0]?.slug ?? null;
  };

  if (osType === "ar_consertos") {
    // AR brand handled above, returns early
  } else if (osType === "partner") {
    // partner: sem plano = basic, Premium/Cortesia = custom
    const planSlug = await planSlugFor(ownerId);
    variant = planSlug === "premium" || planSlug === "cortesia" ? "custom" : "basic";
  } else if (osType === "none") {
    // none: parceiro cria depois -> sempre OS do parceiro (basic por padrão, custom se premium)
    if (so.os_generated_at) {
      // Já gerou - mantém o tipo travado
      const planSlug = await planSlugFor(ownerId);
      variant = planSlug === "premium" || planSlug === "cortesia" ? "custom" : "basic";
    } else {
      // Primeira geração -> grava os_type = partner (trava) e registra geração
      const planSlug = await planSlugFor(ownerId);
      variant = planSlug === "premium" || planSlug === "cortesia" ? "custom" : "basic";

      await admin
        .from("service_orders")
        .update({
          os_type: "partner",
          os_generated_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", so.id);
    }
  }

  // Branding do documento (spec §4.3):
  //  - os_type 'ar_consertos' → marca AR travada, sem customização;
  //  - os_type 'partner'/'none' → marca do parceiro; o template dele
  //    (partner_warranty_templates) só entra na variante "custom"
  //    (Premium/Cortesia), que é quem tem o recurso de personalização.
  const isARBrand = (so.os_type || "ar_consertos") === "ar_consertos";
  let template: {
    company_name: string;
    primary_color: string;
    cnpj: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
  };

  if (isARBrand) {
    const { data: site } = await admin
      .from("site_settings")
      .select("primary_color")
      .limit(1)
      .maybeSingle();
    template = {
      company_name: "AR Consertos",
      primary_color: site?.primary_color || "#C9A84C",
      cnpj: null,
      phone: null,
      email: null,
      address: null,
    };
  } else {
    let branding: {
      company_name?: string | null;
      company_cnpj?: string | null;
      company_address?: string | null;
      company_phone?: string | null;
      company_email?: string | null;
      primary_color?: string | null;
    } | null = null;

    if (variant === "custom" && ownerId) {
      const { data: tpl } = await admin
        .from("partner_warranty_templates")
        .select(
          "company_name, company_cnpj, company_address, company_phone, company_email, primary_color"
        )
        .eq("partner_id", ownerId)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle();
      branding = tpl;
    }

    template = {
      company_name: branding?.company_name || ownerPartner?.full_name || "AR Consertos",
      primary_color: branding?.primary_color || "#C9A84C",
      cnpj: branding?.company_cnpj || null,
      phone: branding?.company_phone || ownerPartner?.phone || null,
      email: branding?.company_email || ownerPartner?.email || null,
      address: branding?.company_address || ownerPartner?.address || null,
    };
  }

  const p = ownerPartner;
  // Normaliza a order para o gerador (partner como objeto único)
  const normalizedOrder = {
    ...so,
    partner: p,
  };

  // Fotos "antes/depois" da OS (bucket privado) normalizadas para JPEG no PDF.
  // Falhas são ignoradas: o PDF é gerado mesmo sem fotos.
  const pdfPhotos = await loadServiceOrderPdfPhotos(
    admin,
    so.before_photos,
    so.after_photos
  );

  if (isARBrand) {
    // ─── OS da AR: gerador server-compatible (pdf-lib) ───
    const arData: AROSData = {
      id: so.id,
      category: so.category,
      client_name: so.client_name,
      client_cpf: so.client_cpf,
      client_phone: so.client_phone,
      address: so.address,
      scheduled_date: so.scheduled_date,
      status: so.status,
      total: so.total,
      commission_percentage: so.commission_percentage,
      partner_value: so.partner_value,
      technical_report: so.technical_report,
      before_photos: so.before_photos,
      after_photos: so.after_photos,
      payment_method: so.payment_method,
      payment_status: so.payment_status,
      amount_paid: so.amount_paid,
      completed_at: so.completed_at,
      created_at: so.created_at,
      updated_at: so.updated_at,
      order_id: so.order_id,
    };

    const empresa: EmpresaInfo = {
      nome: "AR Consertos",
      cnpj: "(79) 99944-6596",
      endereco: "Itabaiana/SE",
      telefone: "(79) 99944-6596",
      email: "contato@arconsertos.com.br",
      site: "www.arconsertos.com.br",
    };

    const arBytes = await generateAROSPDF(arData, empresa, {
      beforePhotos: pdfPhotos.before,
      afterPhotos: pdfPhotos.after,
    });
    if (!arBytes) throw new Error("Falha ao gerar o PDF da A.R Consertos");
    return { bytes: arBytes, osType };
  }

  // OS do parceiro: gerador próprio (nunca igual ao da AR)
  const bytes = await generatePartnerOSPDF({
    variant,
    order: normalizedOrder,
    template,
    beforePhotos: pdfPhotos.before,
    afterPhotos: pdfPhotos.after,
  });

  return { bytes, osType };
}
