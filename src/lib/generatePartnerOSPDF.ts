import { PDFDocument, rgb, StandardFonts, PageSizes } from "pdf-lib";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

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
}

const COLORS = {
  primary: [30, 58, 138] as [number, number, number],    // Indigo 700 - headers
  accent: [227, 6, 19] as [number, number, number],       // Brand red
  gold: [201, 168, 76] as [number, number, number],      // Gold
  dark: [26, 26, 26] as [number, number, number],        // Near black - text
  light: [248, 249, 252] as [number, number, number],    // Light gray - backgrounds
  border: [226, 232, 240] as [number, number, number],   // Border gray
  success: [34, 197, 94] as [number, number, number],    // Green
  warning: [245, 158, 16] as [number, number, number],   // Orange
  muted: [140, 140, 140] as [number, number, number],    // Gray text
};

function rgbFromArr(arr: [number, number, number]) {
  return rgb(arr[0] / 255, arr[1] / 255, arr[2] / 255);
}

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

function drawText(
  page: any,
  text: string,
  x: number,
  y: number,
  options: { size?: number; font?: any; color?: any; maxWidth?: number; lineHeight?: number } = {}
) {
  const { size = 10, font, color = rgb(1, 1, 1), maxWidth, lineHeight = 1.3 } = options;
  if (!text) return y;

  const lines = maxWidth
    ? splitTextToLines(text, font || page.font, size, maxWidth, page)
    : [text];

  let currentY = y;
  for (const line of lines) {
    page.drawText(line, {
      x,
      y: currentY,
      size,
      font: font || page.font,
      color,
    });
    currentY -= size * lineHeight;
  }
  return currentY;
}

function splitTextToLines(text: string, font: any, size: number, maxWidth: number, page: any): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const width = font.widthOfTextAtSize(testLine, size);
    if (width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
}

async function drawHeader(
  page: any,
  font: any,
  fontBold: any,
  template: Template,
  yStart: number,
  pageWidth: number
): Promise<number> {
  const margin = 15;
  const headerHeight = 35;
  const primary = rgbFromArr(hexToRgb(template.primary_color || "#C9A84C"));

  // Barra superior com cor da empresa
  page.drawRectangle({
    x: 0,
    y: yStart - 5,
    width: pageWidth,
    height: headerHeight,
    color: primary,
  });

  // Logo/Empresa
  let y = yStart + 20;
  page.drawText((template.company_name || "PARCEIRO").toUpperCase(), {
    x: margin,
    y,
    size: 16,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  y -= 10;

  // Info da empresa
  const infoLines: string[] = [];
  if (template.cnpj) infoLines.push(`CNPJ: ${template.cnpj}`);
  if (template.phone) infoLines.push(`Tel: ${template.phone}`);
  if (template.email) infoLines.push(`Email: ${template.email}`);
  if (template.address) infoLines.push(`End: ${template.address}`);

  for (const line of infoLines) {
    page.drawText(line, {
      x: margin,
      y,
      size: 7.5,
      font,
      color: rgb(0.9, 0.9, 0.9),
    });
    y -= 10;
  }

  // OS # à direita
  const osId = "OS-" + String((page as any).osId || "").slice(0, 8).toUpperCase();
  page.drawText(osId, {
    x: pageWidth - margin,
    y: yStart + 20,
    size: 13,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`Emitido em: ${format(new Date(), "dd/MM/yyyy", { locale: ptBR })}`, {
    x: pageWidth - margin,
    y: yStart + 13,
    size: 7.5,
    font,
    color: rgb(0.9, 0.9, 0.9),
  });
  page.drawText(`OS: ${formatDateOnlyBR((page as any).orderCreatedAt)}`, {
    x: pageWidth - margin,
    y: yStart + 6,
    size: 7.5,
    font,
    color: rgb(0.9, 0.9, 0.9),
  });

  return yStart - headerHeight - 8;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const bigint = parseInt(clean, 16);
  return [
    ((bigint >> 16) & 255) / 255,
    ((bigint >> 8) & 255) / 255,
    (bigint & 255) / 255,
  ];
}

async function drawSection(
  page: any,
  font: any,
  fontBold: any,
  title: string,
  content: (page: any, font: any, fontBold: any, y: number) => Promise<number>,
  yStart: number,
  pageWidth: number,
  pageHeight: number,
  margin: number
): Promise<number> {
  let y = yStart;

  (page as any).sectionNum = ((page as any).sectionNum || 0) + 1;

  const primary = rgbFromArr(COLORS.primary);
  page.drawText(`${(page as any).sectionNum}. ${title}`, {
    x: margin,
    y,
    size: 9.5,
    font: fontBold,
    color: primary,
  });
  y -= 7;

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  y -= 7;

  y = await content(page, font, fontBold, y);

  return y;
}

async function drawClientSection(
  page: any,
  font: any,
  fontBold: any,
  order: PartnerOSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("Nome:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(order.client_name, { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

  if (order.client_phone) {
    page.drawText("Telefone:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
    page.drawText(order.client_phone, { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
    y -= 12;
  }

  if (order.address) {
    page.drawText("Endereço:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
    const addrLines = splitTextToLines(order.address, font, 8, pageWidth - margin - 60 - margin, page);
    for (let i = 0; i < addrLines.length; i++) {
      page.drawText(addrLines[i], { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
      y -= 12;
    }
  }

  return y;
}

async function drawServiceInfoSection(
  page: any,
  font: any,
  fontBold: any,
  order: PartnerOSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("Equipamento:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(order.category || "—", { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

  page.drawText("Descrição do problema:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  const probLines = splitTextToLines(order.technical_report || "Não informado", font, 8, pageWidth - margin - 60 - margin, page);
  for (const line of probLines) {
    page.drawText(line, { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
    y -= 12;
  }
  y -= 4;

  page.drawText("Data/hora agendada:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(formatDateBR(order.scheduled_date), { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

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
  page.drawText("Status:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(statusLabels[order.status] || order.status, { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

  return y;
}

async function drawFinancialsSection(
  page: any,
  font: any,
  fontBold: any,
  order: PartnerOSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  const total = order.total ?? 0;
  const commPct = order.commission_percentage ?? 0;
  const commValue = total * (commPct / 100);
  const partnerVal = order.partner_value ?? (total - commValue);

  // Box de valores
  const boxH = 55;
  page.drawRectangle({
    x: margin,
    y: y - boxH + 4,
    width: pageWidth - margin * 2,
    height: boxH,
    color: rgb(0.98, 0.98, 0.98),
    borderWidth: 0.5,
    borderColor: rgbFromArr(COLORS.border),
  });

  let boxY = y - 4;

  page.drawText("Valor Total:", { x: margin + 8, y: boxY, size: 9, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(formatBRL(total), { x: pageWidth - margin - 80, y: boxY, size: 9, font, color: rgbFromArr(COLORS.dark) });
  boxY -= 14;

  if (commPct > 0) {
    page.drawText(`Comissão (${commPct}%):`, { x: margin + 8, y: boxY, size: 9, font: fontBold, color: rgbFromArr(COLORS.dark) });
    page.drawText(formatBRL(commValue), { x: pageWidth - margin - 80, y: boxY, size: 9, font, color: rgbFromArr(COLORS.accent) });
    boxY -= 14;
  }

  page.drawText("Valor do Parceiro:", { x: margin + 8, y: boxY, size: 9, font: fontBold, color: rgbFromArr(COLORS.success) });
  page.drawText(formatBRL(partnerVal), { x: pageWidth - margin - 80, y: boxY, size: 9, font: fontBold, color: rgbFromArr(COLORS.success) });
  boxY -= 14;

  y -= boxH + 8;
  return y;
}

async function drawChecklistSection(
  page: any,
  font: any,
  fontBold: any,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("CHECKLIST DE CONCLUSÃO", {
    x: margin,
    y,
    size: 9.5,
    font: fontBold,
    color: rgbFromArr(COLORS.primary),
  });
  y -= 12;

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  y -= 10;

  const items = [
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
  ];

  for (const item of items) {
    // Checkbox
    page.drawRectangle({
      x: margin,
      y: y - 2,
      width: 12,
      height: 12,
      borderWidth: 1,
      borderColor: rgb(0.5, 0.5, 0.5),
    });
    page.drawText(item, {
      x: margin + 18,
      y,
      size: 9,
      font,
      color: rgbFromArr(COLORS.dark),
    });
    y -= 16;
  }

  return y - 8;
}

async function drawSignaturesSection(
  page: any,
  font: any,
  fontBold: any,
  order: PartnerOSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("ASSINATURAS", {
    x: margin,
    y,
    size: 9.5,
    font: fontBold,
    color: rgbFromArr(COLORS.primary),
  });
  y -= 12;

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  y -= 16;

  const sigW = (pageWidth - margin * 2 - 20) / 2;

  // Cliente
  page.drawLine({
    start: { x: margin, y: y + 10 },
    end: { x: margin + sigW, y: y + 10 },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  page.drawText("Cliente", { x: margin, y: y + 14, size: 7, font, color: rgbFromArr(COLORS.muted) });
  page.drawText(order.client_name, { x: margin, y: y + 18, size: 8, font, color: rgbFromArr(COLORS.dark) });

  // Técnico/Parceiro
  const techName = order.partner?.full_name || "Técnico Responsável";
  page.drawLine({
    start: { x: margin + sigW + 20, y: y + 10 },
    end: { x: margin + sigW * 2 + 20, y: y + 10 },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  page.drawText("Técnico Responsável", { x: margin + sigW + 20, y: y + 14, size: 7, font, color: rgbFromArr(COLORS.muted) });
  page.drawText(techName, { x: margin + sigW + 20, y: y + 18, size: 8, font, color: rgbFromArr(COLORS.dark) });

  y -= 30;
  return y;
}

async function drawTechnicalReportSection(
  page: any,
  font: any,
  fontBold: any,
  order: PartnerOSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("LAUDO TÉCNICO", {
    x: margin,
    y,
    size: 9.5,
    font: fontBold,
    color: rgbFromArr(COLORS.primary),
  });
  y -= 12;

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  y -= 10;

  const reportLines = splitTextToLines(order.technical_report || "", font, 9, pageWidth - margin * 2, page);
  for (const line of reportLines) {
    page.drawText(line, { x: margin, y, size: 9, font, color: rgbFromArr(COLORS.dark) });
    y -= 11;
    if (y < 60) break;
  }

  return y - 8;
}

async function drawWarrantySection(
  page: any,
  font: any,
  fontBold: any,
  order: PartnerOSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("CONDIÇÕES DE GARANTIA", {
    x: margin,
    y,
    size: 9.5,
    font: fontBold,
    color: rgbFromArr(COLORS.primary),
  });
  y -= 12;

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  y -= 8;

  // Box verde de garantia
  const boxH = 32;
  page.drawRectangle({
    x: margin,
    y: y - boxH + 4,
    width: pageWidth - margin * 2,
    height: boxH,
    color: rgb(0.96, 1, 0.96),
    borderWidth: 0.5,
    borderColor: rgbFromArr(COLORS.success),
  });

  page.drawText("CERTIFICADO DE GARANTIA", {
    x: margin + 6,
    y: y - 4,
    size: 8.5,
    font: fontBold,
    color: rgbFromArr(COLORS.success),
  });

  page.drawText("Prazo: 90 (noventa) dias a partir da data de conclusão do serviço.", {
    x: margin + 6,
    y: y - 12,
    size: 7,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  page.drawText("Cobertura: mesmo defeito reparado, peças substituídas e mão de obra.", {
    x: margin + 6,
    y: y - 18,
    size: 7,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  page.drawText("Para acionar: apresente este documento ou informe o número da O.S.", {
    x: margin + 6,
    y: y - 24,
    size: 7,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  y -= boxH + 6;

  // Texto legal
  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.2,
    color: rgbFromArr(COLORS.border),
  });
  y -= 6;

  const legalText = "A empresa observará a garantia legal aplicável aos serviços realizados, respeitando os direitos assegurados pelo Código de Defesa do Consumidor [Lei nº 8.078/1990, art. 26, II - prazo de 90 dias]. Danos decorrentes de queda, impacto, mau uso, instalação inadequada, ligação elétrica inadequada, sobretensão, líquidos, umidade, oxidação, intervenção ou reparo por terceiros serão submetidos à avaliação técnica. Nenhum serviço adicional com custo será realizado sem prévia autorização.";
  const legalLines = splitTextToLines(legalText, font, 6.5, pageWidth - margin * 2, page);
  for (const line of legalLines) {
    page.drawText(line, { x: margin, y, size: 6.5, font, color: rgbFromArr(COLORS.dark) });
    y -= 9;
  }
  y -= 6;

  return y;
}

async function drawFooter(
  page: any,
  font: any,
  template: Template,
  yStart: number,
  pageWidth: number,
  pageHeight: number,
  margin: number
): Promise<void> {
  const y = 15;
  const primary = hexToRgb(template.primary_color || "#C9A84C");

  page.drawLine({
    start: { x: margin, y: 18 },
    end: { x: pageWidth - margin, y: 18 },
    thickness: 0.2,
    color: rgb(primary[0], primary[1], primary[2]),
  });

  page.drawText(`${template.company_name} · Ordem de Serviço`, {
    x: margin,
    y,
    size: 6.5,
    font,
    color: rgbFromArr(COLORS.muted),
  });

  page.drawText(`Emitido em ${format(new Date(), "dd/MM/yyyy HH:mm", { locale: ptBR })}`, {
    x: pageWidth - margin - 120,
    y,
    size: 6.5,
    font,
    color: rgbFromArr(COLORS.muted),
  });
}

async function drawDeliverySection(
  page: any,
  font: any,
  fontBold: any,
  order: PartnerOSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("ENTREGA DO EQUIPAMENTO", {
    x: margin,
    y,
    size: 9.5,
    font: fontBold,
    color: rgbFromArr(COLORS.primary),
  });
  y -= 12;

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  y -= 10;

  const checks = [
    "Equipamento entregue",
    "Acessórios conferidos",
    "Equipamento testado",
    "Pagamento registrado",
    "Ordem de Serviço enviada ao cliente",
    "Condições de garantia disponibilizadas",
  ];

  for (const item of checks) {
    page.drawRectangle({
      x: margin,
      y: y - 2,
      width: 10,
      height: 10,
      borderWidth: 1,
      borderColor: rgb(0.5, 0.5, 0.5),
    });
    page.drawText(item, {
      x: margin + 15,
      y,
      size: 8,
      font,
      color: rgbFromArr(COLORS.dark),
    });
    y -= 14;
  }
  y -= 4;

  page.drawText(`Data de entrega: ${order.completed_at ? formatDateOnlyBR(order.completed_at) : "___/___/_______"}  Hora: ___:___`, {
    x: margin, y, size: 7, font, color: rgbFromArr(COLORS.dark),
  });
  y -= 14;

  return y;
}

export async function generatePartnerOSPDF({
  variant,
  order,
  template,
}: GenerateOptions): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const pdfPage = pdfDoc.addPage(PageSizes.A4);
  const { width: pageWidth, height: pageHeight } = pdfPage.getSize();
  const margin = 15;

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Background branco
  pdfPage.drawRectangle({
    x: 0,
    y: 0,
    width: pageWidth,
    height: pageHeight,
    color: rgb(1, 1, 1),
  });

  // Attach metadata to page for helper functions
  (pdfPage as any).osId = order.id;
  (pdfPage as any).orderCreatedAt = order.created_at;
  (pdfPage as any).sectionNum = 0;

  let y = pageHeight - 20;

  // Header
  y = await drawHeader(pdfPage, font, fontBold, template, y, pageWidth);

  // 1. DADOS DO CLIENTE
  y = await drawSection(
    pdfPage, font, fontBold,
    "DADOS DO CLIENTE",
    (p, f, fb, yPos) => drawClientSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  // 2. DADOS DO SERVIÇO
  y = await drawSection(
    pdfPage, font, fontBold,
    "DADOS DO SERVIÇO",
    (p, f, fb, yPos) => drawServiceInfoSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  // 3. VALORES
  y = await drawSection(
    pdfPage, font, fontBold,
    "VALORES",
    (p, f, fb, yPos) => drawFinancialsSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  // 4. CHECKLIST (apenas variant custom / Premium-Cortesia)
  if (variant === "custom") {
    y = await drawSection(
      pdfPage, font, fontBold,
      "CHECKLIST DE CONCLUSÃO",
      (p, f, fb, yPos) => drawChecklistSection(p, f, fb, yPos, pageWidth, margin),
      y, pageWidth, pageHeight, margin
    );
  }

  // 5. ASSINATURAS
  y = await drawSection(
    pdfPage, font, fontBold,
    "ASSINATURAS",
    (p, f, fb, yPos) => drawSignaturesSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  // 6. LAUDO TÉCNICO (se houver)
  if (order.technical_report) {
    y = await drawSection(
      pdfPage, font, fontBold,
      "LAUDO TÉCNICO",
      (p, f, fb, yPos) => drawTechnicalReportSection(p, f, fb, order, yPos, pageWidth, margin),
      y, pageWidth, pageHeight, margin
    );
  }

  // 7. ENTREGA DO EQUIPAMENTO
  y = await drawSection(
    pdfPage, font, fontBold,
    "ENTREGA DO EQUIPAMENTO",
    (p, f, fb, yPos) => drawDeliverySection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  // 8. CONDIÇÕES DE GARANTIA
  y = await drawSection(
    pdfPage, font, fontBold,
    "CONDIÇÕES DE GARANTIA",
    (p, f, fb, yPos) => drawWarrantySection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  // Footer em todas as páginas
  const pageCount = pdfDoc.getPageCount();
  for (let i = 0; i < pageCount; i++) {
    const p = pdfDoc.getPage(i);
    await drawFooter(p, font, template, 0, pageWidth, pageHeight, margin);
  }

  return pdfDoc.save();
}