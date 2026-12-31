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

export interface AROSPDFOptions {
  download?: boolean;
  /** Fotos já normalizadas (JPEG) para o registro fotográfico no final do PDF. */
  beforePhotos?: PdfPhotoAsset[];
  afterPhotos?: PdfPhotoAsset[];
}

const COLORS = PDF_COLORS;
const HEADER_HEIGHT = 66;

const STATUS_LABELS: Record<string, string> = {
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

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: "Pendente",
  partial: "Parcial",
  paid: "Pago",
  refunded: "Estornado",
  pendente: "Pendente",
  pago_parcial: "Parcial",
  pago: "Pago",
};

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
  empresa: EmpresaInfo,
  order: AROSData,
  pageWidth: number,
  pageHeight: number
): void {
  const margin = 15;

  // Faixa superior (cabeçalho) — dentro dos limites da página
  page.drawRectangle({
    x: 0,
    y: pageHeight - HEADER_HEIGHT,
    width: pageWidth,
    height: HEADER_HEIGHT,
    color: rgbFromArr(COLORS.dark),
  });

  const rightX = pageWidth - margin;
  const company = (empresa.nome || "A.R. Consertos").toUpperCase();
  const maxCompanyWidth = pageWidth - margin * 2 - 125;
  page.drawText(truncateToWidth(company, fontBold, 17, maxCompanyWidth), {
    x: margin,
    y: pageHeight - 21,
    size: 17,
    font: fontBold,
    color: rgbFromArr(COLORS.light),
  });
  page.drawText("TÉCNICO ELETRODOMÉSTICOS · INVERTER", {
    x: margin,
    y: pageHeight - 32.5,
    size: 9,
    font,
    color: rgb(0.88, 0.9, 0.94),
  });
  page.drawText(
    truncateToWidth(
      `${empresa.endereco || "Itabaiana/SE"} · ${empresa.telefone || "(79) 99944-6596"}`,
      font,
      8.5,
      pageWidth - margin * 2
    ),
    {
      x: margin,
      y: pageHeight - 43,
      size: 8.5,
      font,
      color: rgb(0.88, 0.9, 0.94),
    }
  );
  page.drawText(
    truncateToWidth(empresa.email || "@A.RCONSERTOS", font, 8.5, pageWidth - margin * 2),
    {
      x: margin,
      y: pageHeight - 53,
      size: 8.5,
      font,
      color: rgb(0.88, 0.9, 0.94),
    }
  );

  const osId = `OS-${String(order.id || "").slice(0, 8).toUpperCase()}`;
  drawRight(page, osId, rightX, pageHeight - 21, 14.5, fontBold, rgbFromArr(COLORS.accent));
  drawRight(
    page,
    `Emitido em: ${format(new Date(), "dd/MM/yyyy", { locale: ptBR })}`,
    rightX,
    pageHeight - 33,
    8.5,
    font,
    rgb(0.88, 0.9, 0.94)
  );
  drawRight(
    page,
    `Pedido: ${formatDateOnlyBR(order.created_at)}`,
    rightX,
    pageHeight - 43,
    8.5,
    font,
    rgb(0.88, 0.9, 0.94)
  );
}

function drawFinancialBox(layout: PdfLayout, order: AROSData): void {
  const total = order.total ?? 0;
  const rows: {
    label: string;
    value: string;
    strong?: boolean;
    color?: RgbTuple;
  }[] = [
    { label: "Subtotal", value: formatBRL(total) },
    { label: "TOTAL", value: formatBRL(total), strong: true },
    { label: "Forma de pagamento", value: (order.payment_method || "A combinar").toUpperCase() },
  ];

  if (order.payment_status) {
    const label = PAYMENT_STATUS_LABELS[order.payment_status] || order.payment_status;
    rows.push({
      label: "Status do pagamento",
      value: label,
      color: order.payment_status === "paid" || order.payment_status === "pago"
        ? COLORS.success
        : undefined,
    });
  }
  if (order.amount_paid != null && order.amount_paid > 0) {
    rows.push({
      label: "Valor pago",
      value: formatBRL(order.amount_paid),
      color: COLORS.success,
    });
  }

  const boxH = 10 + rows.length * 15;
  layout.ensure(boxH + 6);
  const top = layout.y + 2;
  const boxY = top - boxH;

  layout.page.drawRectangle({
    x: layout.margin,
    y: boxY,
    width: layout.contentWidth,
    height: boxH,
    color: rgbFromArr(COLORS.light),
    borderWidth: 0.5,
    borderColor: rgbFromArr(COLORS.border),
  });

  let rowY = top - 13.5;
  for (const row of rows) {
    layout.drawText(row.label, layout.margin + 8, rowY, {
      size: 9.5,
      font: layout.fontBold,
      color: row.color ?? COLORS.dark,
    });
    layout.drawText(row.value, layout.pageWidth - layout.margin - 8, rowY, {
      size: 9.5,
      font: row.strong ? layout.fontBold : layout.font,
      color: row.color ?? COLORS.dark,
      align: "right",
    });
    rowY -= 15;
  }

  layout.y = boxY - 8;
}

function drawWarrantySection(layout: PdfLayout): void {
  const legalText =
    "A A.R. Consertos observará a garantia legal aplicável aos serviços realizados, respeitando os direitos assegurados pelo Código de Defesa do Consumidor [Lei nº 8.078/1990, art. 26, II - prazo de 90 dias]. Danos decorrentes de queda, impacto, mau uso, instalação inadequada, ligação elétrica inadequada, sobretensão, líquidos, umidade, oxidação, intervenção ou reparo por terceiros serão submetidos à avaliação técnica. Nenhum serviço adicional com custo será realizado sem prévia autorização.";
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
    borderWidth: 0.4,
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

function drawChecklist(
  layout: PdfLayout,
  items: string[],
  size = 9.5,
  rowH = 14,
  boxSize = 12
): void {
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

function drawSignatures(layout: PdfLayout, order: AROSData): void {
  const sigW = (layout.contentWidth - 20) / 2;
  const lineY = layout.y - 6;

  layout.page.drawLine({
    start: { x: layout.margin, y: lineY },
    end: { x: layout.margin + sigW, y: lineY },
    thickness: 0.4,
    color: rgbFromArr(COLORS.border),
  });
  layout.drawText("Técnico Responsável", layout.margin, lineY - 12, {
    size: 9,
    color: COLORS.muted,
  });
  layout.drawText("A.R Consertos", layout.margin, lineY - 24, {
    size: 9.5,
    font: layout.fontBold,
    color: COLORS.accent,
  });

  const rightX = layout.margin + sigW + 20;
  layout.page.drawLine({
    start: { x: rightX, y: lineY },
    end: { x: rightX + sigW, y: lineY },
    thickness: 0.4,
    color: rgbFromArr(COLORS.border),
  });
  layout.drawText("Cliente", rightX, lineY - 12, {
    size: 9,
    color: COLORS.muted,
  });
  layout.drawText(
    truncateToWidth(order.client_name || "—", layout.font, 9.5, sigW),
    rightX,
    lineY - 24,
    { size: 9.5, color: COLORS.dark }
  );

  layout.y = lineY - 42;
}

function drawCanhoto(layout: PdfLayout, order: AROSData): void {
  layout.ensure(44);
  const page = layout.page;
  const margin = layout.margin;
  const rightX = layout.pageWidth - margin;
  const y = layout.y;

  page.drawLine({
    start: { x: margin, y },
    end: { x: rightX, y },
    thickness: 0.4,
    color: rgbFromArr(COLORS.accent),
    dashArray: [2.5, 2],
  });

  const boxTop = y - 4;
  const boxH = 36;
  page.drawRectangle({
    x: margin,
    y: boxTop - boxH,
    width: layout.contentWidth,
    height: boxH,
    color: rgb(1, 0.96, 0.96),
    borderWidth: 0.4,
    borderColor: rgbFromArr(COLORS.accent),
  });

  layout.drawText("CANHOTO - RECORTAR", margin + 5, boxTop - 11.5, {
    size: 10,
    font: layout.fontBold,
    color: COLORS.accent,
  });

  const leftMaxW = layout.contentWidth - 125;
  layout.drawText(
    `O.S.: ${order.id.slice(0, 8).toUpperCase()}`,
    margin + 5,
    boxTop - 21.5,
    { size: 8.5, color: COLORS.dark }
  );
  layout.drawText(
    truncateToWidth(`Cliente: ${order.client_name}`, layout.font, 8.5, leftMaxW),
    margin + 5,
    boxTop - 32,
    { size: 8.5, color: COLORS.dark }
  );
  layout.drawText(
    `Data: ${format(new Date(), "dd/MM/yyyy", { locale: ptBR })}`,
    rightX - 5,
    boxTop - 21.5,
    { size: 8.5, color: COLORS.dark, align: "right" }
  );
  layout.drawText(`Total: ${formatBRL(order.total)}`, rightX - 5, boxTop - 32, {
    size: 8.5,
    color: COLORS.dark,
    align: "right",
  });

  layout.y = boxTop - boxH - 4;
}

export async function generateAROSPDF(
  order: AROSData,
  empresa: EmpresaInfo,
  opts?: AROSPDFOptions
): Promise<Uint8Array> {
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
    drawHeader(page, font, fontBold, empresa, order, pageWidth, pageHeight);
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

  // ─── 1. DADOS DO CLIENTE ───
  layout.section("DADOS DO CLIENTE", 45, layout.bottomLimit);
  layout.field("Nome", order.client_name);
  if (order.client_cpf) layout.field("CPF/CNPJ", order.client_cpf);
  layout.field("Telefone", order.client_phone || "—");
  if (order.address) layout.field("Endereço", order.address);
  layout.y -= 4;

  // ─── 2. IDENTIFICAÇÃO DO EQUIPAMENTO / PRODUTO ───
  layout.section("IDENTIFICAÇÃO DO EQUIPAMENTO / PRODUTO", 45);
  layout.field("Serviço", order.category || "Serviço");
  layout.field("Data/hora solicitada", formatDateBR(order.scheduled_date));
  layout.field("Status", STATUS_LABELS[order.status] || order.status || "—");
  layout.y -= 4;

  // ─── 3. DIAGNÓSTICO TÉCNICO ───
  layout.section("DIAGNÓSTICO TÉCNICO", 32);
  layout.paragraph(order.technical_report || "Não informado", {
    size: 9.5,
    lineHeight: 13,
    gap: 4,
  });

  // ─── 4. ORÇAMENTO ───
  layout.section("ORÇAMENTO", 100);
  drawFinancialBox(layout, order);

  // ─── 5. AUTORIZAÇÃO DO CLIENTE ───
  layout.section("AUTORIZAÇÃO DO CLIENTE", 80);
  layout.paragraph(
    "Declaro que tive acesso ao orçamento e autorizo a execução do serviço conforme registrado nesta Ordem de Serviço. Estou ciente de que o prazo de garantia começa a contar a partir da data de conclusão do serviço.",
    { size: 9.5, lineHeight: 13, gap: 6 }
  );
  layout.paragraph("Nome: ________________________________  CPF: ________________________________", {
    size: 9,
    lineHeight: 13,
    color: COLORS.muted,
  });
  layout.paragraph(
    "Assinatura: _________________________  Data: ___/___/_______  Hora: ___:___",
    { size: 9, lineHeight: 13, color: COLORS.muted, gap: 6 }
  );

  // ─── 6. SERVIÇO REALIZADO (quando concluído) ───
  if (order.status === "completed" || order.status === "concluido") {
    layout.section("SERVIÇO REALIZADO", 60);
    layout.field("Serviço", order.category || "Serviço");
    if (order.completed_at) {
      layout.field("Data conclusão", formatDateOnlyBR(order.completed_at));
    }
    layout.field("Técnico", "A.R Consertos");
    layout.y -= 4;
  }

  // ─── 7. CONDIÇÕES DE GARANTIA ───
  layout.section("CONDIÇÕES DE GARANTIA", 130);
  drawWarrantySection(layout);

  // ─── 8. ENTREGA DO EQUIPAMENTO ───
  layout.section("ENTREGA DO EQUIPAMENTO", 115);
  drawChecklist(layout, [
    "Equipamento entregue",
    "Acessórios conferidos",
    "Equipamento testado",
    "Pagamento registrado",
    "Ordem de Serviço enviada ao cliente",
    "Condições de garantia disponibilizadas",
  ]);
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

  // ─── 9. ASSINATURAS ───
  layout.section("ASSINATURAS", 56);
  drawSignatures(layout, order);

  // ─── 10. REGISTRO FOTOGRÁFICO (final do documento, antes do canhoto) ───
  await layout.photoGallery(
    [
      { title: "ANTES DO SERVIÇO", labelPrefix: "Antes", photos: opts?.beforePhotos || [] },
      { title: "DEPOIS DO SERVIÇO", labelPrefix: "Depois", photos: opts?.afterPhotos || [] },
    ],
    { reserveBottom: 50 }
  );

  // Canhoto destacável (sempre no rodapé da última página)
  drawCanhoto(layout, order);

  // Rodapé com página X de Y em todas as páginas
  layout.drawFooters({
    leftText: () => "A.R Consertos · Documento de controle e garantia do cliente",
  });

  return pdfDoc.save();
}
