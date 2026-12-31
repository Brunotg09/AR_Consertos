import { PDFDocument, rgb, StandardFonts, PageSizes } from "pdf-lib";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import {
  PdfLayout,
  PDF_COLORS,
  rgbFromArr,
  splitTextToLines,
  truncateToWidth,
  type PdfPhotoAsset,
  type RgbTuple,
} from "@/lib/osPdfLayout";

export interface PartnerOSData {
  id: string;
  category: string | null;
  client_name: string;
  client_phone: string | null;
  address: string | null;
  scheduled_date: string | null;
  status: string;
  total: number | null;
  commission_percentage: number | null;
  partner_value: number | null;
  technical_report: string | null;
  before_photos: string[] | null;
  after_photos: string[] | null;
  completed_at: string | null;
  created_at: string;
  partner: {
    full_name: string;
    company_name?: string | null;
    primary_color?: string | null;
    cnpj?: string | null;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
  } | null;
}

export interface Template {
  company_name: string;
  primary_color: string;
  cnpj: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
}

export type Variant = "basic" | "custom";

export interface GenerateOptions {
  variant: Variant;
  order: PartnerOSData;
  template: Template;
  /** Fotos já normalizadas (JPEG) para o registro fotográfico no final do PDF. */
  beforePhotos?: PdfPhotoAsset[];
  afterPhotos?: PdfPhotoAsset[];
}

const COLORS = PDF_COLORS;
const HEADER_HEIGHT = 66;

function formatBRL(value: number | null | undefined): string {
  if (value == null) return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

function formatDateBR(dateStr: string | null): string {
  if (!dateStr) return "—";
  try {
    return format(new Date(dateStr), "dd/MM/yyyy HH:mm", { locale: ptBR });
  } catch {
    return dateStr;
  }
}

function formatDateOnlyBR(dateStr: string | null): string {
  if (!dateStr) return "—";
  try {
    return format(new Date(dateStr), "dd/MM/yyyy", { locale: ptBR });
  } catch {
    return dateStr;
  }
}

/** Converte #RRGGBB em componentes normalizados (0..1). */
function hexToRgb(hex: string): [number, number, number] {
  const clean = (hex || "#C9A84C").replace("#", "");
  const full = clean.length === 3
    ? clean.split("").map((c) => c + c).join("")
    : clean.padEnd(6, "0").slice(0, 6);
  const bigint = parseInt(full, 16);
  if (Number.isNaN(bigint)) return [201 / 255, 168 / 255, 76 / 255];
  return [
    ((bigint >> 16) & 255) / 255,
    ((bigint >> 8) & 255) / 255,
    (bigint & 255) / 255,
  ];
}

function drawRight(
  page: any,
  text: string,
  rightX: number,
  y: number,
  size: number,
  font: any,
  color: any
): void {
  page.drawText(text, {
    x: rightX - font.widthOfTextAtSize(text, size),
    y,
    size,
    font,
    color,
  });
}

function drawHeader(
  page: any,
  font: any,
  fontBold: any,
  template: Template,
  order: PartnerOSData,
  pageWidth: number,
  pageHeight: number
): void {
  const margin = 15;
  const primary = hexToRgb(template.primary_color || "#C9A84C");
  const primaryColor = rgb(primary[0], primary[1], primary[2]);

  // Barra superior com a cor da empresa (dentro dos limites da página)
  page.drawRectangle({
    x: 0,
    y: pageHeight - HEADER_HEIGHT,
    width: pageWidth,
    height: HEADER_HEIGHT,
    color: primaryColor,
  });

  const rightX = pageWidth - margin;
  const company = (template.company_name || "PARCEIRO").toUpperCase();
  page.drawText(truncateToWidth(company, fontBold, 17, pageWidth - margin * 2 - 125), {
    x: margin,
    y: pageHeight - 21,
    size: 17,
    font: fontBold,
    color: rgb(1, 1, 1),
  });

  const infoParts: string[] = [];
  if (template.cnpj) infoParts.push(`CNPJ: ${template.cnpj}`);
  if (template.phone) infoParts.push(`Tel: ${template.phone}`);
  if (template.email) infoParts.push(`Email: ${template.email}`);
  if (template.address) infoParts.push(`End: ${template.address}`);

  if (infoParts.length) {
    const maxInfoW = pageWidth - margin * 2 - 150;
    const allLines = splitTextToLines(infoParts.join(" · "), font, 8.5, maxInfoW);
    const shown = allLines.slice(0, 2);
    let infoY = pageHeight - 33;
    shown.forEach((line, idx) => {
      let text = line;
      if (idx === shown.length - 1 && allLines.length > 2) {
        text = truncateToWidth(`${line} …`, font, 8.5, maxInfoW);
      }
      page.drawText(text, {
        x: margin,
        y: infoY,
        size: 8.5,
        font,
        color: rgb(0.93, 0.93, 0.95),
      });
      infoY -= 11;
    });
  }

  const osId = `OS-${String(order.id || "").slice(0, 8).toUpperCase()}`;
  drawRight(page, osId, rightX, pageHeight - 21, 14.5, fontBold, rgb(1, 1, 1));
  drawRight(
    page,
    `Emitido em: ${format(new Date(), "dd/MM/yyyy", { locale: ptBR })}`,
    rightX,
    pageHeight - 33,
    8.5,
    font,
    rgb(0.93, 0.93, 0.95)
  );
  drawRight(
    page,
    `OS: ${formatDateOnlyBR(order.created_at)}`,
    rightX,
    pageHeight - 43,
    8.5,
    font,
    rgb(0.93, 0.93, 0.95)
  );
}

function drawFinancialBox(layout: PdfLayout, order: PartnerOSData): void {
  const total = order.total ?? 0;
  const commPct = order.commission_percentage ?? 0;
  const commValue = total * (commPct / 100);
  const partnerVal = order.partner_value ?? (total - commValue);

  const rows: { label: string; value: string; strong?: boolean; color?: RgbTuple }[] = [
    { label: "Valor Total", value: formatBRL(total), strong: true },
  ];
  if (commPct > 0) {
    rows.push({
      label: `Comissão (${commPct}%)`,
      value: formatBRL(commValue),
      color: COLORS.accent,
    });
  }
  rows.push({
    label: "Valor do Parceiro",
    value: formatBRL(partnerVal),
    strong: true,
    color: COLORS.success,
  });

  const boxH = 10 + rows.length * 16;
  layout.ensure(boxH + 6);
  const top = layout.y + 2;
  const boxY = top - boxH;

  layout.page.drawRectangle({
    x: layout.margin,
    y: boxY,
    width: layout.contentWidth,
    height: boxH,
    color: rgb(0.98, 0.98, 0.98),
    borderWidth: 0.5,
    borderColor: rgbFromArr(COLORS.border),
  });

  let rowY = top - 14;
  for (const row of rows) {
    layout.drawText(row.label, layout.margin + 8, rowY, {
      size: 10,
      font: layout.fontBold,
      color: row.color ?? COLORS.dark,
    });
    layout.drawText(row.value, layout.pageWidth - layout.margin - 8, rowY, {
      size: 10,
      font: row.strong ? layout.fontBold : layout.font,
      color: row.color ?? COLORS.dark,
      align: "right",
    });
    rowY -= 16;
  }

  layout.y = boxY - 8;
}

function drawChecklist(layout: PdfLayout, items: string[], rowH: number, boxSize: number, size: number): void {
  for (const item of items) {
    layout.ensure(rowH);
    layout.page.drawRectangle({
      x: layout.margin,
      y: layout.y - 3,
      width: boxSize,
      height: boxSize,
      borderWidth: 1,
      borderColor: rgb(0.5, 0.5, 0.5),
    });
    layout.drawText(item, layout.margin + boxSize + 6, layout.y, {
      size,
      color: COLORS.dark,
    });
    layout.y -= rowH;
  }
}

function drawSignatures(layout: PdfLayout, order: PartnerOSData): void {
  const sigW = (layout.contentWidth - 20) / 2;
  const lineY = layout.y - 6;
  const techName = order.partner?.full_name || "Técnico Responsável";

  layout.page.drawLine({
    start: { x: layout.margin, y: lineY },
    end: { x: layout.margin + sigW, y: lineY },
    thickness: 0.4,
    color: rgbFromArr(COLORS.border),
  });
  layout.drawText("Cliente", layout.margin, lineY - 12, { size: 9, color: COLORS.muted });
  layout.drawText(
    truncateToWidth(order.client_name || "—", layout.font, 9.5, sigW),
    layout.margin,
    lineY - 24,
    { size: 9.5, color: COLORS.dark }
  );

  const rightX = layout.margin + sigW + 20;
  layout.page.drawLine({
    start: { x: rightX, y: lineY },
    end: { x: rightX + sigW, y: lineY },
    thickness: 0.4,
    color: rgbFromArr(COLORS.border),
  });
  layout.drawText("Técnico Responsável", rightX, lineY - 12, { size: 9, color: COLORS.muted });
  layout.drawText(truncateToWidth(techName, layout.font, 9.5, sigW), rightX, lineY - 24, {
    size: 9.5,
    color: COLORS.dark,
  });

  layout.y = lineY - 42;
}

function drawWarrantySection(layout: PdfLayout): void {
  const legalText =
    "A empresa observará a garantia legal aplicável aos serviços realizados, respeitando os direitos assegurados pelo Código de Defesa do Consumidor [Lei nº 8.078/1990, art. 26, II - prazo de 90 dias]. Danos decorrentes de queda, impacto, mau uso, instalação inadequada, ligação elétrica inadequada, sobretensão, líquidos, umidade, oxidação, intervenção ou reparo por terceiros serão submetidos à avaliação técnica. Nenhum serviço adicional com custo será realizado sem prévia autorização.";
  const legalSize = 8.2;
  const legalLineHeight = 11.5;
  const legalLines = splitTextToLines(legalText, layout.font, legalSize, layout.contentWidth);
  const legalH = legalLines.length * legalLineHeight;

  const boxH = 52;
  layout.ensure(boxH + 18 + legalH + 6);
  const top = layout.y + 2;
  const boxY = top - boxH;

  layout.page.drawRectangle({
    x: layout.margin,
    y: boxY,
    width: layout.contentWidth,
    height: boxH,
    color: rgb(0.96, 1, 0.96),
    borderWidth: 0.5,
    borderColor: rgbFromArr(COLORS.success),
  });

  layout.drawText("CERTIFICADO DE GARANTIA", layout.margin + 6, top - 12, {
    size: 10.5,
    font: layout.fontBold,
    color: COLORS.success,
  });
  layout.drawText("Prazo: 90 (noventa) dias a partir da data de conclusão do serviço.", layout.margin + 6, top - 24, {
    size: 9,
    color: COLORS.dark,
  });
  layout.drawText("Cobertura: mesmo defeito reparado, peças substituídas e mão de obra.", layout.margin + 6, top - 34, {
    size: 9,
    color: COLORS.dark,
  });
  layout.drawText("Para acionar: apresente este documento ou informe o número da O.S.", layout.margin + 6, top - 44, {
    size: 9,
    color: COLORS.dark,
  });

  layout.y = boxY - 8;

  layout.page.drawLine({
    start: { x: layout.margin, y: layout.y + 3 },
    end: { x: layout.pageWidth - layout.margin, y: layout.y + 3 },
    thickness: 0.2,
    color: rgbFromArr(COLORS.border),
  });
  layout.y -= 4;

  layout.paragraph(legalText, { size: legalSize, lineHeight: legalLineHeight, gap: 4 });
}

export async function generatePartnerOSPDF({
  variant,
  order,
  template,
  beforePhotos = [],
  afterPhotos = [],
}: GenerateOptions): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const [pageWidth, pageHeight] = PageSizes.A4;

  const addPage = () => {
    const page = pdfDoc.addPage(PageSizes.A4);
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
      color: rgb(1, 1, 1),
    });
    drawHeader(page, font, fontBold, template, order, pageWidth, pageHeight);
    return { page, contentTop: pageHeight - HEADER_HEIGHT - 12 };
  };

  const layout = new PdfLayout({
    doc: pdfDoc,
    pageWidth,
    pageHeight,
    font,
    fontBold,
    addPage,
  });

  const statusLabels: Record<string, string> = {
    aberta: "Aberta",
    agendada: "Agendada",
    em_andamento: "Em andamento",
    in_progress: "Em andamento",
    accepted: "Aceito",
    concluida: "Concluída",
    completed: "Concluído",
    cancelada: "Cancelada",
    expired: "Expirada",
    offered: "Ofertado",
    pending: "Pendente",
  };

  // ─── 1. DADOS DO CLIENTE ───
  layout.section("DADOS DO CLIENTE", 45);
  layout.field("Nome", order.client_name);
  if (order.client_phone) layout.field("Telefone", order.client_phone);
  if (order.address) layout.field("Endereço", order.address);
  layout.y -= 4;

  // ─── 2. DADOS DO SERVIÇO ───
  layout.section("DADOS DO SERVIÇO", 60);
  layout.field("Equipamento", order.category || "—");
  layout.field("Descrição do problema", order.technical_report || "Não informado");
  layout.field("Data/hora agendada", formatDateBR(order.scheduled_date));
  layout.field("Status", statusLabels[order.status] || order.status || "—");
  layout.y -= 4;

  // ─── 3. VALORES ───
  layout.section("VALORES", 85);
  drawFinancialBox(layout, order);

  // ─── 4. CHECKLIST DE CONCLUSÃO (apenas variant custom / Premium-Cortesia) ───
  if (variant === "custom") {
    layout.section("CHECKLIST DE CONCLUSÃO", 170);
    drawChecklist(
      layout,
      [
        "Equipamento ligado e testado",
        "Função principal OK",
        "Funções secundárias OK",
        "Peças substituídas conferidas",
        "Funcionando normalmente",
        "Equipamento entregue ao cliente",
        "Acessórios conferidos",
        "Pagamento registrado",
        "OS enviada ao cliente",
        "Garantia disponibilizada",
      ],
      15,
      13,
      9.5
    );
    layout.y -= 8;
  }

  // ─── 5. ASSINATURAS ───
  layout.section("ASSINATURAS", 56);
  drawSignatures(layout, order);

  // ─── 6. LAUDO TÉCNICO (se houver) ───
  if (order.technical_report) {
    layout.section("LAUDO TÉCNICO", 32);
    layout.paragraph(order.technical_report, { size: 9.5, lineHeight: 13, gap: 4 });
  }

  // ─── 7. ENTREGA DO EQUIPAMENTO ───
  layout.section("ENTREGA DO EQUIPAMENTO", 120);
  drawChecklist(
    layout,
    [
      "Equipamento entregue",
      "Acessórios conferidos",
      "Equipamento testado",
      "Pagamento registrado",
      "Ordem de Serviço enviada ao cliente",
      "Condições de garantia disponibilizadas",
    ],
    15,
    13,
    9.5
  );
  layout.y -= 2;
  layout.ensure(16);
  layout.drawText(
    `Data de entrega: ${
      order.completed_at ? formatDateOnlyBR(order.completed_at) : "___/___/_______"
    }  Hora: ___:___`,
    layout.margin,
    layout.y,
    { size: 9.5, color: COLORS.dark }
  );
  layout.y -= 16;

  // ─── 8. CONDIÇÕES DE GARANTIA ───
  layout.section("CONDIÇÕES DE GARANTIA", 130);
  drawWarrantySection(layout);

  // ─── 9. REGISTRO FOTOGRÁFICO (no final do documento) ───
  await layout.photoGallery([
    { title: "ANTES DO SERVIÇO", labelPrefix: "Antes", photos: beforePhotos },
    { title: "DEPOIS DO SERVIÇO", labelPrefix: "Depois", photos: afterPhotos },
  ]);

  // ─── Rodapé em todas as páginas (com página X de Y) ───
  const companyName = template.company_name || "Parceiro";
  const emittedText = `Emitido em ${format(new Date(), "dd/MM/yyyy HH:mm", { locale: ptBR })}`;
  const pageWidthForFooter = layout.pageWidth;
  const margin = layout.margin;

  layout.drawFooters({
    leftText: () => {
      // calcula espaço disponível descontando o texto emitido e "Página X de Y"
      const pageLabelW = font.widthOfTextAtSize("Página 00 de 00", 8);
      const emittedW = font.widthOfTextAtSize(emittedText, 8);
      const maxLeft = pageWidthForFooter - margin * 2 - pageLabelW - emittedW - 28;
      return truncateToWidth(`${companyName} · Ordem de Serviço`, font, 8, Math.max(60, maxLeft));
    },
    render: (page, i, count) => {
      const pageLabel = `Página ${i + 1} de ${count}`;
      const pageLabelW = font.widthOfTextAtSize(pageLabel, 8);
      const emittedW = font.widthOfTextAtSize(emittedText, 8);
      page.drawText(emittedText, {
        x: pageWidthForFooter - margin - pageLabelW - 14 - emittedW,
        y: 5.5,
        size: 8,
        font,
        color: rgbFromArr(COLORS.muted),
      });
    },
  });

  return pdfDoc.save();
}
