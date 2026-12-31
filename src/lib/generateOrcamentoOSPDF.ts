import { PDFDocument, PageSizes, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export type OrderTypeOption = "servico" | "venda" | "servico_venda";

export interface OrcamentoOSItem {
  id: string;
  description: string;
  unitPrice: number;
  quantity: number;
}

export interface OrcamentoOSData {
  osNumber: string;
  date: string; // DD/MM/YYYY
  validityDays: number;
  orderType: OrderTypeOption;
  companyName: string;
  companySubtitle: string;
  responsibleLabel: string;
  attentionText?: string;
  clientName: string;
  clientPhone: string;
  clientAddress: string;
  items: OrcamentoOSItem[];
  discount: number;
  /** Total mínimo de linhas visíveis na tabela (completa com linhas em branco para preenchimento manual). */
  minRows?: number;
  /** URL ou Data URL (webp/png/jpg) da logo. Default: /logo_ArConsertos.webp */
  logoUrl?: string | null;
}

// Paleta inspirada no modelo enviado pelo usuário (azul-marinho institucional + cinza-azulado claro)
const NAVY = rgb(27 / 255, 58 / 255, 87 / 255); // #1B3A57
const NAVY_DARK = rgb(18 / 255, 42 / 255, 65 / 255); // #122A41
const TEXT_DARK = rgb(24 / 255, 32 / 255, 44 / 255);
const TEXT_MUTED = rgb(88 / 255, 102 / 255, 118 / 255);
const ROW_ALT = rgb(236 / 255, 241 / 255, 247 / 255); // #ECF1F7
const TABLE_HEADER_BG = rgb(224 / 255, 232 / 255, 241 / 255); // #E0E8F1
const BORDER_COLOR = rgb(125 / 255, 145 / 255, 168 / 255);
const LINE_LIGHT = rgb(180 / 255, 192 / 255, 206 / 255);
const WHITE = rgb(1, 1, 1);

/** Sanitiza caracteres fora do WinAnsi para evitar exceções no pdf-lib StandardFonts. */
function safeText(input: string | null | undefined): string {
  if (!input) return "";
  return String(input)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    // Mantém apenas ASCII imprimível + Latin-1 (inclui acentos PT-BR, º, ª, ç, etc.)
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "");
}

function formatBRLValue(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatBRLCurrency(value: number): string {
  return `R$ ${formatBRLValue(value)}`;
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const clean = safeText(text).trim();
  if (!clean) return [""];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

/** Converte qualquer imagem (webp, png, jpg, dataURL) para bytes PNG via canvas no browser. */
async function loadLogoAsPngBytes(url: string): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (typeof window === "undefined" || !url) return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      if (!url.startsWith("data:")) {
        el.crossOrigin = "anonymous";
      }
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Falha ao carregar imagem da logo"));
      el.src = url;
    });

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;

    // Redimensiona mantendo proporção para manter o PDF leve e nítido
    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const targetW = Math.max(1, Math.round(w * scale));
    const targetH = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL("image/png");
    const base64 = dataUrl.split(",")[1];
    if (!base64) return null;
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { bytes, width: targetW, height: targetH };
  } catch {
    return null;
  }
}

function drawCheckbox(page: PDFPage, x: number, y: number, size: number, checked: boolean) {
  page.drawRectangle({
    x,
    y,
    width: size,
    height: size,
    borderColor: NAVY_DARK,
    borderWidth: 1,
    color: checked ? NAVY : WHITE,
  });

  if (checked) {
    // Checkmark vetorial branco
    page.drawLine({
      start: { x: x + size * 0.22, y: y + size * 0.5 },
      end: { x: x + size * 0.43, y: y + size * 0.24 },
      thickness: 1.5,
      color: WHITE,
    });
    page.drawLine({
      start: { x: x + size * 0.43, y: y + size * 0.24 },
      end: { x: x + size * 0.8, y: y + size * 0.78 },
      thickness: 1.5,
      color: WHITE,
    });
  }
}

function drawCenteredText(page: PDFPage, text: string, x: number, width: number, y: number, size: number, font: PDFFont, color = TEXT_DARK) {
  const clean = safeText(text);
  const w = font.widthOfTextAtSize(clean, size);
  page.drawText(clean, { x: x + (width - w) / 2, y, size, font, color });
}

function drawRightText(page: PDFPage, text: string, rightX: number, y: number, size: number, font: PDFFont, color = TEXT_DARK) {
  const clean = safeText(text);
  const w = font.widthOfTextAtSize(clean, size);
  page.drawText(clean, { x: rightX - w, y, size, font, color });
}

/**
 * Gera o PDF no layout A4 "ORÇAMENTO / ORDEM DE SERVIÇO".
 * Retorna os bytes do PDF (Uint8Array).
 */
export async function buildOrcamentoOSPDF(data: OrcamentoOSData): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const [pageW, pageH] = PageSizes.A4; // 595.28 x 841.89
  const margin = 38;
  const contentW = pageW - margin * 2;
  const barH = 14;

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const logoAsset = await loadLogoAsPngBytes(data.logoUrl ?? "/logo_ArConsertos.webp");
  let embeddedLogo = null;
  if (logoAsset) {
    try {
      embeddedLogo = await doc.embedPng(logoAsset.bytes);
    } catch {
      embeddedLogo = null;
    }
  }

  let page = doc.addPage(PageSizes.A4);

  const paintFrame = (p: PDFPage) => {
    p.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: WHITE });
    // Faixa superior azul-marinho
    p.drawRectangle({ x: 0, y: pageH - barH, width: pageW, height: barH, color: NAVY });
    // Faixa inferior azul-marinho
    p.drawRectangle({ x: 0, y: 0, width: pageW, height: barH, color: NAVY });
  };

  paintFrame(page);

  let y = pageH - barH - 26;

  // ── CABEÇALHO ──────────────────────────────────────────────
  const boxW = 158;
  const boxH = 68;
  const boxX = pageW - margin - boxW;
  const boxY = y - boxH + 10;

  // Logo + Nome da Empresa
  let textStartX = margin;
  if (embeddedLogo && logoAsset) {
    const maxLogoW = 58;
    const maxLogoH = 58;
    const ratio = Math.min(maxLogoW / logoAsset.width, maxLogoH / logoAsset.height);
    const drawW = logoAsset.width * ratio;
    const drawH = logoAsset.height * ratio;
    page.drawImage(embeddedLogo, {
      x: margin,
      y: boxY + (boxH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
    textStartX = margin + drawW + 12;
  }

  const companyName = safeText(data.companyName || "A.R CONSERTOS");
  const companySubtitle = safeText(data.companySubtitle || "Assistência Técnica, Consertos e Vendas");

  page.drawText(companyName, {
    x: textStartX,
    y: boxY + 38,
    size: 20,
    font: fontBold,
    color: NAVY_DARK,
  });
  page.drawText(companySubtitle, {
    x: textStartX,
    y: boxY + 23,
    size: 9.5,
    font,
    color: TEXT_MUTED,
  });

  // Box lateral direito: Nº OS / Data / Validade
  page.drawRectangle({
    x: boxX,
    y: boxY,
    width: boxW,
    height: boxH,
    borderColor: NAVY_DARK,
    borderWidth: 1,
    color: WHITE,
  });

  const infoX = boxX + 10;
  page.drawText("Nº OS:", { x: infoX, y: boxY + 50, size: 9.5, font: fontBold, color: TEXT_DARK });
  page.drawText(safeText(data.osNumber || "—"), { x: infoX + 36, y: boxY + 50, size: 9.5, font, color: TEXT_DARK });
  page.drawLine({ start: { x: infoX, y: boxY + 44 }, end: { x: boxX + boxW - 10, y: boxY + 44 }, thickness: 0.6, color: LINE_LIGHT });

  page.drawText("Data:", { x: infoX, y: boxY + 29, size: 9.5, font: fontBold, color: TEXT_DARK });
  page.drawText(safeText(data.date || "—"), { x: infoX + 30, y: boxY + 29, size: 9.5, font, color: TEXT_DARK });
  page.drawLine({ start: { x: infoX, y: boxY + 23 }, end: { x: boxX + boxW - 10, y: boxY + 23 }, thickness: 0.6, color: LINE_LIGHT });

  const validityDays = Math.max(0, Number(data.validityDays) || 0);
  page.drawText("Validade da OS:", { x: infoX, y: boxY + 8, size: 9, font: fontBold, color: TEXT_DARK });
  page.drawText(`${validityDays} ${validityDays === 1 ? "dia" : "dias"}`, {
    x: infoX + 74,
    y: boxY + 8,
    size: 9,
    font,
    color: TEXT_DARK,
  });

  // Título principal
  y = boxY - 24;
  page.drawText("ORÇAMENTO / ORDEM DE SERVIÇO", {
    x: margin,
    y,
    size: 13.5,
    font: fontBold,
    color: TEXT_DARK,
  });

  // ── TIPO DE ORDEM ──────────────────────────────────────────
  y -= 30;
  page.drawText("TIPO DE ORDEM", { x: margin, y, size: 10.5, font: fontBold, color: TEXT_DARK });
  y -= 20;

  const cbSize = 11;
  const orderOptions: { key: OrderTypeOption; label: string; offset: number }[] = [
    { key: "servico", label: "SERVIÇO", offset: 0 },
    { key: "venda", label: "VENDA", offset: 112 },
    { key: "servico_venda", label: "SERVIÇO + VENDA", offset: 210 },
  ];

  for (const opt of orderOptions) {
    const ox = margin + opt.offset;
    drawCheckbox(page, ox, y - 1, cbSize, data.orderType === opt.key);
    page.drawText(opt.label, { x: ox + cbSize + 6, y: y + 1, size: 9.5, font, color: TEXT_DARK });
  }

  y -= 13;
  page.drawLine({ start: { x: margin, y }, end: { x: pageW - margin, y }, thickness: 0.75, color: LINE_LIGHT });

  // ── DADOS DO CLIENTE ───────────────────────────────────────
  y -= 22;
  page.drawText("DADOS DO CLIENTE", { x: margin, y, size: 10.5, font: fontBold, color: TEXT_DARK });

  y -= 20;
  page.drawText("Cliente:", { x: margin, y, size: 9.5, font, color: TEXT_DARK });
  page.drawText(safeText(data.clientName), { x: margin + 40, y: y + 1, size: 9.5, font: fontBold, color: TEXT_DARK });
  page.drawLine({ start: { x: margin + 38, y: y - 3 }, end: { x: pageW - margin, y: y - 3 }, thickness: 0.7, color: LINE_LIGHT });

  y -= 22;
  page.drawText("Telefone:", { x: margin, y, size: 9.5, font, color: TEXT_DARK });
  page.drawText(safeText(data.clientPhone), { x: margin + 46, y: y + 1, size: 9.5, font, color: TEXT_DARK });
  const phoneEndX = margin + 190;
  page.drawLine({ start: { x: margin + 44, y: y - 3 }, end: { x: phoneEndX, y: y - 3 }, thickness: 0.7, color: LINE_LIGHT });

  const addrLabelX = phoneEndX + 16;
  page.drawText("Endereço:", { x: addrLabelX, y, size: 9.5, font, color: TEXT_DARK });
  const addrMaxW = pageW - margin - (addrLabelX + 48);
  const addrLines = wrapText(data.clientAddress, font, 9, addrMaxW);
  page.drawText(addrLines[0] || "", { x: addrLabelX + 48, y: y + 1, size: 9, font, color: TEXT_DARK });
  page.drawLine({ start: { x: addrLabelX + 46, y: y - 3 }, end: { x: pageW - margin, y: y - 3 }, thickness: 0.7, color: LINE_LIGHT });

  y -= 13;
  page.drawLine({ start: { x: margin, y }, end: { x: pageW - margin, y }, thickness: 0.75, color: LINE_LIGHT });

  // ── TABELA DE ITENS ────────────────────────────────────────
  y -= 24;
  page.drawText("ITENS / PRODUTOS / SERVIÇOS", { x: margin, y, size: 10.5, font: fontBold, color: TEXT_DARK });
  y -= 10;

  // Larguras das colunas (soma = contentW ≈ 519.28)
  const colId = 54;
  const colUnit = 92;
  const colQty = 44;
  const colTotal = 86;
  const colDesc = contentW - colId - colUnit - colQty - colTotal;

  const colX = {
    id: margin,
    desc: margin + colId,
    unit: margin + colId + colDesc,
    qty: margin + colId + colDesc + colUnit,
    total: margin + colId + colDesc + colUnit + colQty,
  };

  const drawTableHeader = (topY: number) => {
    const h = 24;
    page.drawRectangle({ x: margin, y: topY - h, width: contentW, height: h, color: TABLE_HEADER_BG, borderColor: BORDER_COLOR, borderWidth: 0.8 });
    // Divisórias verticais
    for (const vx of [colX.desc, colX.unit, colX.qty, colX.total]) {
      page.drawLine({ start: { x: vx, y: topY }, end: { x: vx, y: topY - h }, thickness: 0.7, color: BORDER_COLOR });
    }
    const textY = topY - 15;
    drawCenteredText(page, "ID", colX.id, colId, textY, 9, fontBold, TEXT_DARK);
    drawCenteredText(page, "Produto / Serviço (Descrição)", colX.desc, colDesc, textY, 9, fontBold, TEXT_DARK);
    drawCenteredText(page, "Valor Unitário (R$)", colX.unit, colUnit, textY, 9, fontBold, TEXT_DARK);
    drawCenteredText(page, "Qtd", colX.qty, colQty, textY, 9, fontBold, TEXT_DARK);
    drawCenteredText(page, "Total (R$)", colX.total, colTotal, textY, 9, fontBold, TEXT_DARK);
    return topY - h;
  };

  y = drawTableHeader(y);

  const filledItems = (data.items || []).filter(
    (it) => it.description?.trim() || it.id?.trim() || it.unitPrice > 0
  );
  const minRows = Math.max(filledItems.length, data.minRows ?? 6);
  const totalRows = minRows;

  const minBottomForFooter = barH + 145;

  for (let i = 0; i < totalRows; i++) {
    const item = filledItems[i];
    const descLines = item ? wrapText(item.description, font, 9, colDesc - 12) : [""];
    const rowH = Math.max(22, descLines.length * 12 + 10);

    // Quebra de página se não couber a linha
    if (y - rowH < minBottomForFooter && i < totalRows) {
      page = doc.addPage(PageSizes.A4);
      paintFrame(page);
      y = pageH - barH - 32;
      page.drawText(`ORÇAMENTO / ORDEM DE SERVIÇO — Nº ${safeText(data.osNumber || "—")} (continuação)`, {
        x: margin,
        y,
        size: 10,
        font: fontBold,
        color: NAVY_DARK,
      });
      y -= 12;
      y = drawTableHeader(y);
    }

    const rowBg = i % 2 === 1 ? ROW_ALT : WHITE;
    page.drawRectangle({ x: margin, y: y - rowH, width: contentW, height: rowH, color: rowBg, borderColor: BORDER_COLOR, borderWidth: 0.7 });

    for (const vx of [colX.desc, colX.unit, colX.qty, colX.total]) {
      page.drawLine({ start: { x: vx, y }, end: { x: vx, y: y - rowH }, thickness: 0.6, color: BORDER_COLOR });
    }

    if (item) {
      const centerY = y - rowH / 2 - 3;
      drawCenteredText(page, item.id || "-", colX.id, colId, centerY, 8.8, font, TEXT_DARK);

      let ly = y - 14;
      for (const line of descLines) {
        page.drawText(line, { x: colX.desc + 6, y: ly, size: 9, font, color: TEXT_DARK });
        ly -= 12;
      }

      drawRightText(page, formatBRLValue(item.unitPrice), colX.qty - 8, centerY, 9, font, TEXT_DARK);
      drawCenteredText(page, String(item.quantity || 1), colX.qty, colQty, centerY, 9, font, TEXT_DARK);
      const lineTotal = (Number(item.unitPrice) || 0) * (Number(item.quantity) || 1);
      drawRightText(page, formatBRLValue(lineTotal), pageW - margin - 8, centerY, 9, font, TEXT_DARK);
    } else {
      // Linha guia sutil para preenchimento manual quando impresso
      const lineY = y - rowH + 6;
      page.drawLine({ start: { x: colX.id + 8, y: lineY }, end: { x: colX.desc - 8, y: lineY }, thickness: 0.5, color: LINE_LIGHT });
      page.drawLine({ start: { x: colX.desc + 10, y: lineY }, end: { x: colX.unit - 10, y: lineY }, thickness: 0.5, color: LINE_LIGHT });
      page.drawLine({ start: { x: colX.unit + 12, y: lineY }, end: { x: colX.qty - 12, y: lineY }, thickness: 0.5, color: LINE_LIGHT });
      page.drawLine({ start: { x: colX.qty + 10, y: lineY }, end: { x: colX.total - 10, y: lineY }, thickness: 0.5, color: LINE_LIGHT });
      page.drawLine({ start: { x: colX.total + 12, y: lineY }, end: { x: pageW - margin - 12, y: lineY }, thickness: 0.5, color: LINE_LIGHT });
    }

    y -= rowH;
  }

  // ── CAIXA DE TOTAIS (alinhada à direita, anexada à tabela) ──
  const subtotal = filledItems.reduce(
    (sum, it) => sum + (Number(it.unitPrice) || 0) * (Number(it.quantity) || 1),
    0
  );
  const discount = Math.max(0, Number(data.discount) || 0);
  const total = Math.max(0, subtotal - discount);

  const labelColW = 70;
  const valColW = colTotal;
  const totalsW = labelColW + valColW;
  const totalsX = pageW - margin - totalsW;
  const tRowH = 22;

  const totalsRows = [
    { label: "Subtotal:", value: formatBRLCurrency(subtotal), bold: true, bg: WHITE },
    { label: "Desconto:", value: discount > 0 ? `- ${formatBRLCurrency(discount)}` : "R$ _______", bold: false, bg: WHITE },
    { label: "TOTAL:", value: formatBRLCurrency(total), bold: true, bg: ROW_ALT },
  ];

  for (const tr of totalsRows) {
    page.drawRectangle({ x: totalsX, y: y - tRowH, width: totalsW, height: tRowH, color: tr.bg, borderColor: BORDER_COLOR, borderWidth: 0.8 });
    page.drawLine({ start: { x: totalsX + labelColW, y }, end: { x: totalsX + labelColW, y: y - tRowH }, thickness: 0.6, color: BORDER_COLOR });

    const ty = y - tRowH / 2 - 3;
    drawRightText(page, tr.label, totalsX + labelColW - 8, ty, 9.5, tr.bold ? fontBold : font, TEXT_DARK);
    drawRightText(page, tr.value, pageW - margin - 8, ty, tr.bold ? 9.8 : 9, tr.bold ? fontBold : font, TEXT_DARK);
    y -= tRowH;
  }

  // ── AVISO DE VALIDADE ──────────────────────────────────────
  y -= 26;
  const attentionText =
    data.attentionText?.trim() ||
    `Orçamento válido por ${validityDays} ${validityDays === 1 ? "dia" : "dias"} a partir da data de emissão.`;
  page.drawText("ATENÇÃO:", { x: margin, y, size: 9.5, font: fontBold, color: TEXT_DARK });
  page.drawText(safeText(attentionText), {
    x: margin + fontBold.widthOfTextAtSize("ATENÇÃO: ", 9.5),
    y,
    size: 9.5,
    font,
    color: TEXT_DARK,
  });

  // ── ASSINATURAS (próximas ao rodapé) ───────────────────────
  const sigY = barH + 54;
  const sigW = 215;

  // Assinatura do Cliente
  page.drawLine({ start: { x: margin, y: sigY }, end: { x: margin + sigW, y: sigY }, thickness: 0.9, color: TEXT_DARK });
  drawCenteredText(page, "Assinatura do Cliente", margin, sigW, sigY - 14, 9, font, TEXT_DARK);

  // Assinatura Responsável
  const rightSigX = pageW - margin - sigW;
  page.drawLine({ start: { x: rightSigX, y: sigY }, end: { x: rightSigX + sigW, y: sigY }, thickness: 0.9, color: TEXT_DARK });
  drawCenteredText(
    page,
    data.responsibleLabel?.trim() || "A.R Consertos - Responsável",
    rightSigX,
    sigW,
    sigY - 14,
    9,
    font,
    TEXT_DARK
  );

  return doc.save();
}

export async function downloadOrcamentoOSPDF(data: OrcamentoOSData): Promise<void> {
  const bytes = await buildOrcamentoOSPDF(data);
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const safeOs = safeText(data.osNumber || "novo").replace(/[^a-zA-Z0-9_-]/g, "");
  const a = document.createElement("a");
  a.href = url;
  a.download = `Orcamento_OS_${safeOs || "AR_Consertos"}.pdf`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function openOrcamentoOSPDFPreview(data: OrcamentoOSData): Promise<void> {
  const bytes = await buildOrcamentoOSPDF(data);
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener,noreferrer");
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
