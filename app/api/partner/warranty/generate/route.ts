import { NextRequest } from "next/server";
import { createAdminSupabase } from "@/lib/supabase-admin";
import { getPartnerId, badRequest, notFound, serverError } from "@/lib/partner-api-helpers";
import { getEffectivePartnerPlan } from "@/lib/partner-plan";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import {
  MAX_LOGO_BYTES,
  resolveWarrantyLogoUrl,
} from "@/lib/warranty-logo";

/**
 * POST /api/partner/warranty/generate
 * Gera PDF de garantia para uma service_order concluída do parceiro.
 * Body: { service_order_id: string, preview?: boolean }
 * Requisitos: plano com allows_photos (Premium/Cortesia).
 */
export async function POST(req: NextRequest) {
  try {
    const { partnerId, error } = await getPartnerId();
    if (error) return error;

    const admin = createAdminSupabase();
    if (!admin) return serverError();

    const body = await req.json().catch(() => null);
    const soId = body?.service_order_id?.toString().trim() ?? "";
    if (!soId) return badRequest("service_order_id obrigatório");

    // Plano
    const effective = await getEffectivePartnerPlan(admin, partnerId!);
    if (!effective.limits.allowsPhotos) {
      return badRequest(
        "Seu plano não permite gerar PDF de garantia. Upgrade para Premium ou Cortesia."
      );
    }

    // OS do parceiro
    const { data: so, error: soError } = await admin
      .from("service_orders")
      .select("*")
      .eq("id", soId)
      .or(`partner_id.eq.${partnerId},accepted_by.eq.${partnerId}`)
      .eq("status", "completed")
      .maybeSingle();

    if (soError) throw soError;
    if (!so) {
      return notFound("OS não encontrada, não concluída ou não pertence a você");
    }

    // Ficha vinculada (equipamento / endereço)
    const { data: ficha } = await admin
      .from("partner_fichas")
      .select("*")
      .eq("service_order_id", soId)
      .maybeSingle();

    // Template
    const { data: template } = await admin
      .from("partner_warranty_templates")
      .select("*")
      .eq("partner_id", partnerId)
      .maybeSingle();

    // Parceiro (para nome/telefone/e-mail e user_id do log)
    const { data: partner } = await admin
      .from("partners")
      .select("full_name, phone, email, user_id")
      .eq("id", partnerId)
      .maybeSingle();

    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const { width, height } = page.getSize();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const primaryColor = template?.primary_color ?? "#C9A84C";
    const secondaryColor = template?.secondary_color ?? "#E30613";
    const hexToRgb = (hex: string) => {
      const clean = (hex || "").replace("#", "");
      if (clean.length !== 6) return rgb(0.79, 0.66, 0.3);
      return rgb(
        parseInt(clean.slice(0, 2), 16) / 255,
        parseInt(clean.slice(2, 4), 16) / 255,
        parseInt(clean.slice(4, 6), 16) / 255
      );
    };
    const primary = hexToRgb(primaryColor);
    const secondary = hexToRgb(secondaryColor);

    let y = height - 50;

    // Logo — a URL vem do template do parceiro e era passada direta ao
    // fetch (SSRF). Só https no Storage do próprio projeto ou data URL.
    const logoUrl = resolveWarrantyLogoUrl(template?.logo_url, {
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    });

    if (logoUrl) {
      try {
        const logoRes = await fetch(logoUrl, {
          // Sem seguir redirect para fora da origem validada.
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        });

        if (logoRes.ok) {
          const logoBytes = await logoRes.arrayBuffer();

          // Teto de tamanho: evita PDF gigante.
          if (logoBytes.byteLength <= MAX_LOGO_BYTES) {
            const isPng =
              logoUrl.startsWith("data:image/png") ||
              logoUrl.toLowerCase().includes(".png");
            const logoImg = isPng
              ? await pdfDoc.embedPng(logoBytes)
              : await pdfDoc.embedJpg(logoBytes);
            const scaled = logoImg.scaleToFit(80, 80);
            page.drawImage(logoImg, { x: 50, y: y - scaled.height + 10, width: scaled.width, height: scaled.height });
          }
        }
      } catch {
        // ignora erro de logo: a garantia sai sem a imagem
      }
    }

    page.drawText(template?.warranty_title ?? "TERMO DE GARANTIA", {
      x: 50,
      y,
      size: 20,
      font: fontBold,
      color: primary,
    });
    y -= 30;

    page.drawLine({
      start: { x: 50, y },
      end: { x: width - 50, y },
      thickness: 2,
      color: primary,
    });
    y -= 20;

    // Empresa
    page.drawText("EMPRESA PRESTADORA", { x: 50, y, size: 12, font: fontBold, color: secondary });
    y -= 18;
    const companyName = template?.company_name || partner?.full_name || "—";
    const empresaLines = [
      `Nome: ${companyName}`,
      `CNPJ: ${template?.company_cnpj || "—"}`,
      `Telefone: ${template?.company_phone || partner?.phone || "—"}`,
      `E-mail: ${template?.company_email || partner?.email || "—"}`,
    ];
    for (const line of empresaLines) {
      page.drawText(line, { x: 50, y, size: 10, font, color: rgb(0, 0, 0) });
      y -= 14;
    }
    y -= 10;

    // Cliente
    page.drawText("CLIENTE", { x: 50, y, size: 12, font: fontBold, color: secondary });
    y -= 18;
    const clienteLines = [
      `Nome: ${ficha?.client_name || so.client_name || "—"}`,
      `Telefone: ${ficha?.client_phone || so.client_phone || "—"}`,
      `Endereço: ${ficha?.address || so.address || "—"}`,
    ];
    for (const line of clienteLines) {
      page.drawText(String(line).slice(0, 90), { x: 50, y, size: 10, font, color: rgb(0, 0, 0) });
      y -= 14;
    }
    y -= 10;

    // Equipamento
    page.drawText("EQUIPAMENTO / SERVIÇO", { x: 50, y, size: 12, font: fontBold, color: secondary });
    y -= 18;
    const equipLines = [
      `Tipo: ${ficha?.equipment_type || ficha?.equipment || so.category || "—"}`,
      `Marca: ${ficha?.equipment_brand || "—"}`,
      `Modelo: ${ficha?.equipment_model || "—"}`,
      `Nº Série: ${ficha?.equipment_serial || "—"}`,
    ];
    for (const line of equipLines) {
      page.drawText(String(line).slice(0, 90), { x: 50, y, size: 10, font, color: rgb(0, 0, 0) });
      y -= 14;
    }
    y -= 10;

    // Termos
    page.drawText("TERMOS DA GARANTIA", { x: 50, y, size: 12, font: fontBold, color: secondary });
    y -= 18;
    const validityDays = template?.validity_days ?? 90;
    const termsText =
      [template?.warranty_intro, template?.warranty_terms, template?.warranty_exclusions]
        .filter(Boolean)
        .join("\n\n") ||
      `Esta garantia cobre defeitos de fabricação e mão de obra pelo prazo de ${validityDays} dias, contados da data de conclusão do serviço. Não cobre danos por mau uso, acidentes, alterações por terceiros ou fenômenos da natureza.`;

    const maxWidth = width - 100;
    for (const paragraph of termsText.split("\n")) {
      if (!paragraph.trim()) {
        y -= 8;
        continue;
      }
      const words = paragraph.split(" ");
      let line = "";
      for (const word of words) {
        const testLine = line + word + " ";
        if (font.widthOfTextAtSize(testLine, 10) > maxWidth && line) {
          page.drawText(line.trim(), { x: 50, y, size: 10, font, color: rgb(0, 0, 0) });
          y -= 14;
          line = word + " ";
        } else {
          line = testLine;
        }
      }
      if (line) {
        page.drawText(line.trim(), { x: 50, y, size: 10, font, color: rgb(0, 0, 0) });
        y -= 14;
      }
      y -= 4;
    }
    y -= 8;

    // Validade
    const completedAt = so.completed_at ? new Date(so.completed_at) : new Date();
    const validUntil = new Date(completedAt.getTime() + validityDays * 24 * 60 * 60 * 1000);
    page.drawText(`Válido até: ${validUntil.toLocaleDateString("pt-BR")}`, {
      x: 50,
      y,
      size: 11,
      font: fontBold,
      color: primary,
    });
    y -= 30;

    // Assinaturas
    page.drawLine({ start: { x: 50, y }, end: { x: 250, y }, thickness: 1, color: rgb(0, 0, 0) });
    page.drawText("Assinatura do Técnico", { x: 50, y: y - 14, size: 9, font, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: 350, y }, end: { x: 550, y }, thickness: 1, color: rgb(0, 0, 0) });
    page.drawText("Assinatura do Cliente", { x: 350, y: y - 14, size: 9, font, color: rgb(0, 0, 0) });

    // Rodapé
    page.drawText(template?.footer_text ?? "AR Consertos - Qualidade e Confiança", {
      x: 50,
      y: 40,
      size: 8,
      font,
      color: rgb(0.5, 0.5, 0.5),
    });

    const pdfBytes = await pdfDoc.save();

    // Log (best-effort — não impede o download)
    try {
      await admin.from("partner_warranty_pdfs").insert({
        partner_id: partnerId,
        template_id: template?.id ?? null,
        source_type: "service_order",
        source_id: soId,
        client_name: ficha?.client_name || so.client_name || "—",
        client_cpf: ficha?.client_cpf || so.client_cpf || null,
        client_phone: ficha?.client_phone || so.client_phone || null,
        equipment: ficha?.equipment_type || so.category || null,
        equipment_brand: ficha?.equipment_brand || null,
        equipment_model: ficha?.equipment_model || null,
        service_date: completedAt.toISOString(),
        warranty_expires_at: validUntil.toISOString(),
        pdf_url: `generated://inline/garantia_${soId.slice(0, 8)}.pdf`,
        pdf_size_bytes: pdfBytes.length,
        generated_by: "partner",
        generated_by_id: partner?.user_id ?? partnerId,
      });
    } catch {
      // ignorado
    }

    return new Response(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="garantia_${soId.slice(0, 8)}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return serverError("Não foi possível gerar o PDF de garantia", err);
  }
}
