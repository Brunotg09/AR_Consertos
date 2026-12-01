import { PDFDocument, rgb, StandardFonts, PageSizes } from "pdf-lib";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

export interface AROSData {
  id: string;
  category: string | null;
  client_name: string;
  client_cpf: string | null;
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
  payment_method: string | null;
  payment_status: string | null;
  amount_paid: number | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  order_id: string | null;
}

export interface EmpresaInfo {
  nome: string;
  cnpj: string;
  endereco: string;
  telefone: string;
  email: string;
  site: string;
}

const COLORS = {
  primary: [30, 58, 138] as [number, number, number],
  accent: [227, 6, 19] as [number, number, number],
  gold: [201, 168, 76] as [number, number, number],
  dark: [26, 26, 26] as [number, number, number],
  light: [248, 249, 252] as [number, number, number],
  border: [226, 232, 240] as [number, number, number],
  success: [34, 197, 94] as [number, number, number],
  warning: [245, 158, 16] as [number, number, number],
  muted: [140, 140, 140] as [number, number, number],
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
  empresa: EmpresaInfo,
  yStart: number,
  pageWidth: number
): Promise<number> {
  const margin = 15;
  const headerHeight = 35;

  page.drawRectangle({
    x: 0,
    y: yStart - 5,
    width: pageWidth,
    height: headerHeight,
    color: rgbFromArr(COLORS.dark),
  });

  let y = yStart + 20;
  page.drawText((empresa.nome || "A.R. Consertos").toUpperCase(), {
    x: margin,
    y,
    size: 16,
    font: fontBold,
    color: rgbFromArr(COLORS.light),
  });
  y -= 10;

  page.drawText("TÉCNICO ELETRODOMÉSTICOS · INVERTER", {
    x: margin,
    y,
    size: 8,
    font,
    color: rgbFromArr(COLORS.light),
  });
  y -= 6;

  page.drawText(`${empresa.endereco || "Itabaiana/SE"} · ${empresa.telefone || "(79) 99944-6596"}`, {
    x: margin,
    y,
    size: 7.5,
    font,
    color: rgbFromArr(COLORS.light),
  });
  y -= 6;

  page.drawText(empresa.email || "@A.RCONSERTOS", {
    x: margin,
    y,
    size: 7.5,
    font,
    color: rgbFromArr(COLORS.light),
  });

  const osId = "OS-" + String((page as any).osId || "").slice(0, 8).toUpperCase();
  page.drawText(osId, {
    x: pageWidth - margin,
    y: yStart + 20,
    size: 13,
    font: fontBold,
    color: rgbFromArr(COLORS.accent),
  });
  page.drawText(`Emitido em: ${format(new Date(), "dd/MM/yyyy", { locale: ptBR })}`, {
    x: pageWidth - margin,
    y: yStart + 14,
    size: 7.5,
    font,
    color: rgbFromArr(COLORS.light),
  });
  page.drawText(`Pedido: ${formatDateOnlyBR((page as any).orderCreatedAt)}`, {
    x: pageWidth - margin,
    y: yStart + 8,
    size: 7.5,
    font,
    color: rgbFromArr(COLORS.light),
  });

  return yStart - headerHeight - 8;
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
  order: AROSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("Nome:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(order.client_name, { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

  if (order.client_cpf) {
    page.drawText("CPF/CNPJ:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
    page.drawText(order.client_cpf, { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
    y -= 12;
  }

  page.drawText("Telefone:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(order.client_phone || "—", { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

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

async function drawEquipmentSection(
  page: any,
  font: any,
  fontBold: any,
  order: AROSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("Serviço:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(order.category || "Serviço", { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

  page.drawText("Descrição do problema:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  const probLines = splitTextToLines(order.technical_report || "Não informado", font, 8, pageWidth - margin - 60 - margin, page);
  for (const line of probLines) {
    page.drawText(line, { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
    y -= 12;
  }
  y -= 4;

  page.drawText("Data/hora solicitada:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(formatDateBR(order.scheduled_date), { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

  return y;
}

async function drawDiagnosisSection(
  page: any,
  font: any,
  fontBold: any,
  order: AROSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  page.drawText("Diagnóstico:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  const diagLines = splitTextToLines(order.technical_report || "Não informado", font, 8, pageWidth - margin * 2, page);
  for (const line of diagLines) {
    page.drawText(line, { x: margin, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
    y -= 10;
  }
  y -= 4;

  return y;
}

async function drawFinancialsSection(
  page: any,
  font: any,
  fontBold: any,
  order: AROSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  const total = order.total ?? 0;
  const paymentMethod = order.payment_method || "A combinar";

  page.drawText("Subtotal:", { x: margin, y, size: 7.5, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(formatBRL(total), { x: pageWidth - margin - 55, y, size: 7.5, font, color: rgbFromArr(COLORS.dark) });
  y -= 10;

  page.drawText("TOTAL:", { x: margin, y, size: 7.5, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(formatBRL(total), { x: pageWidth - margin - 55, y, size: 7.5, font: fontBold, color: rgbFromArr(COLORS.dark) });
  y -= 10;

  page.drawText("Forma de pagamento:", { x: margin, y, size: 7.5, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText(` ${paymentMethod.toUpperCase()}`, { x: margin + 65, y, size: 7.5, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;

  return y;
}

async function drawAuthorizationSection(
  page: any,
  font: any,
  fontBold: any,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  const authText = "Declaro que tive acesso ao orçamento e autorizo a execução do serviço conforme registrado nesta Ordem de Serviço. Estou ciente de que o prazo de garantia começa a contar a partir da data de conclusão do serviço.";
  const authLines = splitTextToLines(authText, font, 7.5, pageWidth - margin * 2, page);
  for (const line of authLines) {
    page.drawText(line, { x: margin, y, size: 7.5, font, color: rgbFromArr(COLORS.dark) });
    y -= 10;
  }
  y -= 4;

  page.drawText("Nome: ________________________________  CPF: ________________________________", {
    x: margin, y, size: 7, font, color: rgbFromArr(COLORS.muted),
  });
  y -= 10;
  page.drawText("Assinatura: _________________________  Data: ___/___/_______  Hora: ___:___", {
    x: margin, y, size: 7, font, color: rgbFromArr(COLORS.muted),
  });
  y -= 14;

  return y;
}

async function drawWarrantySection(
  page: any,
  font: any,
  fontBold: any,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  const boxH = 30;
  page.drawRectangle({
    x: margin,
    y: y - boxH + 4,
    width: pageWidth - margin * 2,
    height: boxH,
    color: rgb(0.96, 1, 0.96),
    borderWidth: 0.4,
    borderColor: rgbFromArr(COLORS.success),
  });

  page.drawText("CERTIFICADO DE GARANTIA", {
    x: margin + 4,
    y: y - 4,
    size: 8.5,
    font: fontBold,
    color: rgbFromArr(COLORS.success),
  });

  page.drawText("Prazo: 90 (noventa) dias a partir da data de conclusão do serviço.", {
    x: margin + 4,
    y: y - 12,
    size: 7,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  page.drawText("Cobertura: mesmo defeito reparado, peças substituídas e mão de obra.", {
    x: margin + 4,
    y: y - 18,
    size: 7,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  page.drawText("Para acionar: apresente este documento ou informe o número da O.S.", {
    x: margin + 4,
    y: y - 24,
    size: 7,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  y -= boxH + 4;

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.2,
    color: rgbFromArr(COLORS.border),
  });
  y -= 6;

  const legalText = "A A.R. Consertos observará a garantia legal aplicável aos serviços realizados, respeitando os direitos assegurados pelo Código de Defesa do Consumidor [Lei nº 8.078/1990, art. 26, II - prazo de 90 dias]. Danos decorrentes de queda, impacto, mau uso, instalação inadequada, ligação elétrica inadequada, sobretensão, líquidos, umidade, oxidação, intervenção ou reparo por terceiros serão submetidos à avaliação técnica. Nenhum serviço adicional com custo será realizado sem prévia autorização.";
  const legalLines = splitTextToLines(legalText, font, 6.8, pageWidth - margin * 2, page);
  for (const line of legalLines) {
    page.drawText(line, { x: margin, y, size: 6.8, font, color: rgbFromArr(COLORS.dark) });
    y -= 9;
  }
  y -= 4;

  return y;
}

async function drawDeliverySection(
  page: any,
  font: any,
  fontBold: any,
  order: AROSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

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
      size: 7,
      font,
      color: rgbFromArr(COLORS.dark),
    });
    y -= 12;
  }
  y -= 4;

  page.drawText(`Data de entrega: ${order.completed_at ? formatDateOnlyBR(order.completed_at) : "___/___/_______"}  Hora: ___:___`, {
    x: margin, y, size: 7, font, color: rgbFromArr(COLORS.dark),
  });
  y -= 12;

  return y;
}

async function drawSignaturesSection(
  page: any,
  font: any,
  fontBold: any,
  order: AROSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  const sigW = (pageWidth - margin * 2 - 10) / 2;

  page.drawLine({
    start: { x: margin, y: y + 10 },
    end: { x: margin + sigW, y: y + 10 },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  page.drawText("Técnico Responsável", { x: margin, y: y + 14, size: 7, font, color: rgbFromArr(COLORS.muted) });
  page.drawText("A.R Consertos", { x: margin, y: y + 18, size: 7, font: fontBold, color: rgbFromArr(COLORS.accent) });

  page.drawLine({
    start: { x: margin + sigW + 10, y: y + 10 },
    end: { x: margin + sigW * 2 + 10, y: y + 10 },
    thickness: 0.3,
    color: rgbFromArr(COLORS.border),
  });
  page.drawText("Cliente", { x: margin + sigW + 10, y: y + 14, size: 7, font, color: rgbFromArr(COLORS.muted) });
  page.drawText(order.client_name, { x: margin + sigW + 10, y: y + 18, size: 7, font, color: rgbFromArr(COLORS.dark) });

  y -= 30;
  return y;
}

async function drawServiceRealizadoSection(
  page: any,
  font: any,
  fontBold: any,
  order: AROSData,
  yStart: number,
  pageWidth: number,
  margin: number
): Promise<number> {
  let y = yStart;

  y = await drawEquipmentSection(page, font, fontBold, order, y, pageWidth, margin);
  if (order.completed_at) {
    page.drawText("Data conclusão:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
    page.drawText(formatDateOnlyBR(order.completed_at), { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
    y -= 12;
  }
  page.drawText("Técnico:", { x: margin, y, size: 8, font: fontBold, color: rgbFromArr(COLORS.dark) });
  page.drawText("A.R Consertos", { x: margin + 60, y, size: 8, font, color: rgbFromArr(COLORS.dark) });
  y -= 12;
  return y;
}

export async function generateAROSPDF(
  order: AROSData,
  empresa: EmpresaInfo,
  opts?: { download?: boolean }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const pdfPage = pdfDoc.addPage(PageSizes.A4);
  const { width: pageWidth, height: pageHeight } = pdfPage.getSize();
  const margin = 15;

  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  pdfPage.drawRectangle({
    x: 0,
    y: 0,
    width: pageWidth,
    height: pageHeight,
    color: rgb(1, 1, 1),
  });

  (pdfPage as any).osId = order.id;
  (pdfPage as any).orderCreatedAt = order.created_at;
  (pdfPage as any).sectionNum = 0;

  let y = pageHeight - 20;

  y = await drawHeader(pdfPage, font, fontBold, empresa, y, pageWidth);

  y = await drawSection(
    pdfPage, font, fontBold,
    "DADOS DO CLIENTE",
    (p, f, fb, yPos) => drawClientSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  y = await drawSection(
    pdfPage, font, fontBold,
    "IDENTIFICAÇÃO DO EQUIPAMENTO / PRODUTO",
    (p, f, fb, yPos) => drawEquipmentSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  y = await drawSection(
    pdfPage, font, fontBold,
    "DIAGNÓSTICO TÉCNICO",
    (p, f, fb, yPos) => drawDiagnosisSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  y = await drawSection(
    pdfPage, font, fontBold,
    "ORÇAMENTO",
    (p, f, fb, yPos) => drawFinancialsSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  y = await drawSection(
    pdfPage, font, fontBold,
    "AUTORIZAÇÃO DO CLIENTE",
    (p, f, fb, yPos) => drawAuthorizationSection(p, f, fb, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  if (order.status === "completed" || order.status === "concluido") {
    y = await drawSection(
      pdfPage, font, fontBold,
      "SERVIÇO REALIZADO",
      (p, f, fb, yPos) => drawServiceRealizadoSection(p, f, fb, order, yPos, pageWidth, margin),
      y, pageWidth, pageHeight, margin
    );
  }

  y = await drawSection(
    pdfPage, font, fontBold,
    "CONDIÇÕES DE GARANTIA",
    (p, f, fb, yPos) => drawWarrantySection(p, f, fb, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  y = await drawSection(
    pdfPage, font, fontBold,
    "ENTREGA DO EQUIPAMENTO",
    (p, f, fb, yPos) => drawDeliverySection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  y = await drawSection(
    pdfPage, font, fontBold,
    "ASSINATURAS",
    (p, f, fb, yPos) => drawSignaturesSection(p, f, fb, order, yPos, pageWidth, margin),
    y, pageWidth, pageHeight, margin
  );

  // Canhoto destacável
  y -= 4;
  pdfPage.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.4,
    color: rgbFromArr(COLORS.accent),
    dashArray: [2.5, 2],
  });
  y -= 4;

  pdfPage.drawRectangle({
    x: margin,
    y: y - 20,
    width: pageWidth - margin * 2,
    height: 20,
    color: rgb(1, 0.96, 0.96),
    borderWidth: 0.4,
    borderColor: rgbFromArr(COLORS.accent),
  });
  pdfPage.drawText("CANHOTO - RECORTAR", {
    x: margin + 4,
    y: y - 4,
    size: 7.5,
    font: fontBold,
    color: rgbFromArr(COLORS.accent),
  });
  pdfPage.drawText(`O.S.: ${order.id.slice(0, 8).toUpperCase()}`, {
    x: margin + 4,
    y: y - 10,
    size: 6.8,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  pdfPage.drawText(`Cliente: ${order.client_name}`, {
    x: margin + 4,
    y: y - 16,
    size: 6.8,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  pdfPage.drawText(`Data: ${format(new Date(), "dd/MM/yyyy", { locale: ptBR })}`, {
    x: pageWidth - margin - 4,
    y: y - 10,
    size: 6.8,
    font,
    color: rgbFromArr(COLORS.dark),
  });
  pdfPage.drawText(`Total: ${formatBRL(order.total)}`, {
    x: pageWidth - margin - 4,
    y: y - 16,
    size: 6.8,
    font,
    color: rgbFromArr(COLORS.dark),
  });

  // Footer em todas as páginas
  const pageCount = pdfDoc.getPageCount();
  for (let i = 0; i < pageCount; i++) {
    const p = pdfDoc.getPage(i);
    p.drawLine({
      start: { x: margin, y: 11 },
      end: { x: pageWidth - margin, y: 11 },
      thickness: 0.2,
      color: rgbFromArr(COLORS.border),
    });
    p.drawText("A.R Consertos · Documento de controle e garantia do cliente", {
      x: margin,
      y: 5,
      size: 6.5,
      font,
      color: rgbFromArr(COLORS.muted),
    });
    p.drawText(`Página ${i + 1} de ${pageCount}`, {
      x: pageWidth - margin,
      y: 5,
      size: 6.5,
      font,
      color: rgbFromArr(COLORS.muted),
    });
  }

  return pdfDoc.save();
}