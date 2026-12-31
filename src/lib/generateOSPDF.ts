"use client";

export interface PDFOrderItem {
  item_type: string;
  item_name: string;
  item_service_type: string | null;
  item_quantity: number;
  item_price: number | null;
  item_payment_status: string | null;
  item_amount_paid: number | null;
  item_scheduled_date: string | null;
  item_problem_description: string | null;
  item_diagnosis: string | null;
  item_completed_at: string | null;
  item_warranty_expires_at: string | null;
  item_product_category: string | null;
  item_product_condition: string | null;
  item_product_images: string[] | null;
  status: string | null;
  teste_equipamento_ligado?: boolean;
  teste_funcao_principal?: boolean;
  teste_funcoes_secundarias?: boolean;
  teste_pecas_substituidas?: boolean;
  teste_funcionando_normalmente?: boolean;
  entrega_equipamento_entregue?: boolean;
  entrega_acessorios_conferidos?: boolean;
  entrega_equipamento_testado?: boolean;
  entrega_pagamento_registrado?: boolean;
  entrega_os_enviada?: boolean;
  entrega_garantia_disponibilizada?: boolean;
  entrega_data?: string | null;
  entrega_hora?: string | null;
}

export interface PDFOrder {
  order_id: string;
  order_status: string;
  order_payment_method: string | null;
  order_total: number;
  order_created_at: string;
  order_notes: string | null;
  order_updated_at: string | null;
  items: PDFOrderItem[];
}

export interface PDFCliente {
  nome: string;
  cpf: string | null;
  telefone: string | null;
  whatsapp: string | null;
  email: string | null;
  endereco: string | null;
  forma_atendimento: string | null;
}

// Color palette - professional blues and grays, accent red/gold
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

interface ClientPdfPhoto {
  dataUrl: string;
  width: number;
  height: number;
  caption: string;
}

const MAX_PDF_PHOTOS = 24;
const PHOTO_MAX_DIMENSION = 1400;

function loadImageElement(src: string, anonymous: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (anonymous) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Falha ao carregar imagem"));
    img.src = src;
  });
}

/**
 * Baixa uma imagem (URL pública do Storage, data URL ou blob) e converte para
 * JPEG via canvas, formato que o jsPDF embute sem depender de WebP.
 * Retorna null em qualquer falha (CORS, rede, arquivo inválido) — o PDF é
 * gerado mesmo sem a foto.
 */
async function loadImageForPdf(
  url: string
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const trimmed = (url || "").trim();
  if (!trimmed) return null;

  const renderToJpeg = async (src: string, anonymous: boolean) => {
    const img = await loadImageElement(src, anonymous);
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const scale = Math.min(1, PHOTO_MAX_DIMENSION / Math.max(w, h));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    return { dataUrl, width: w, height: h };
  };

  const isRemote = /^https?:\/\//i.test(trimmed);
  if (isRemote) {
    try {
      const res = await fetch(trimmed, { mode: "cors", credentials: "omit" });
      if (res.ok) {
        const blob = await res.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
          return await renderToJpeg(objectUrl, false);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
    } catch {
      /* tenta carregar direto como imagem */
    }
  }

  try {
    return await renderToJpeg(trimmed, isRemote);
  } catch {
    return null;
  }
}

async function loadPhotosForPdf(
  entries: { url: string; caption: string }[]
): Promise<ClientPdfPhoto[]> {
  const limited = entries.slice(0, MAX_PDF_PHOTOS);
  const loaded = await Promise.all(
    limited.map(async (entry) => {
      const img = await loadImageForPdf(entry.url);
      return img ? { ...img, caption: entry.caption } : null;
    })
  );
  return loaded.filter((p): p is ClientPdfPhoto => p !== null);
}

function fitTextToWidth(doc: any, text: string, maxWidth: number, fontSize: number): string {
  doc.setFontSize(fontSize);
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && doc.getTextWidth(`${out}…`) > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

/**
 * Desenha a seção "REGISTRO FOTOGRÁFICO" (2 colunas) no final do PDF,
 * criando páginas (com cabeçalho) automaticamente quando necessário.
 */
function drawPhotoGallery(params: {
  doc: any;
  photos: ClientPdfPhoto[];
  pageW: number;
  margin: number;
  getY: () => number;
  setY: (y: number) => void;
  ensureSpace: (neededHeight: number) => void;
  addSectionTitle: (title: string, minContentHeight?: number) => void;
}): void {
  const { doc, photos, pageW, margin, getY, setY, ensureSpace, addSectionTitle } = params;
  if (!photos.length) return;

  const cols = 2;
  const gap = 5;
  const contentW = pageW - margin * 2;
  const colW = (contentW - gap * (cols - 1)) / cols;
  const pad = 2.5;
  const imgH = 50;
  const captionH = 7;
  const cardH = pad * 2 + imgH + captionH;

  // Garante que o título da seção (8mm) e a primeira linha de fotos fiquem juntos
  addSectionTitle("REGISTRO FOTOGRÁFICO", 8 + cardH + 4);

  photos.forEach((photo, index) => {
    const col = index % cols;

    if (col === 0) {
      ensureSpace(cardH + 4);
    }

    const y = getY();
    const x = margin + col * (colW + gap);
    const availW = colW - pad * 2;
    const availH = imgH;

    doc.setFillColor(248, 249, 252);
    doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, colW, cardH, 2, 2, "FD");

    const scale = Math.min(availW / photo.width, availH / photo.height);
    const drawW = photo.width * scale;
    const drawH = photo.height * scale;
    const imgX = x + (colW - drawW) / 2;
    const imgY = y + pad + (availH - drawH) / 2;

    try {
      doc.addImage(photo.dataUrl, "JPEG", imgX, imgY, drawW, drawH);
    } catch {
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
      doc.text("Imagem indisponível", x + colW / 2, y + pad + availH / 2, {
        align: "center",
      });
    }

    doc.setFont("helvetica", "bold");
    doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    const captionText = `Foto ${index + 1}${photo.caption ? ` — ${photo.caption}` : ""}`;
    const caption = fitTextToWidth(doc, captionText, availW, 8.5);
    doc.text(caption, x + pad, y + pad + imgH + 5.4);

    if (col === cols - 1 || index === photos.length - 1) {
      setY(y + cardH + 4);
    }
  });
}

export async function generateOSPDF(
  order: PDFOrder,
  cliente: PDFCliente,
  empresaInfo: { nome: string; cnpj: string; endereco: string; telefone: string; email: string; site: string },
  opts?: { download?: boolean }
): Promise<Uint8Array | void> {
  const [{ jsPDF: JsPDF }, autoTableModule] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableModule.default;

  // Fotos salvas nos itens (Dados do Serviço/Produto) — carregadas antes de
  // montar o documento para entrarem no final da última página.
  const photoEntries: { url: string; caption: string }[] = [];
  for (const item of order.items) {
    const urls = (item.item_product_images || []).filter(
      (u): u is string => typeof u === "string" && u.trim().length > 0
    );
    for (const url of urls) {
      photoEntries.push({ url, caption: item.item_name || "" });
    }
  }
  const photos = await loadPhotosForPdf(photoEntries);

  const doc = new JsPDF({ unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 15;
  const headerHeight = 38;
  const contentTop = 46;
  const marginBottom = 20;
  const maxContentY = pageH - marginBottom;
  let y = contentTop;

  const addHeader = () => {
    doc.setFillColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    doc.rect(0, 0, pageW, headerHeight, "F");

    doc.setTextColor(COLORS.light[0], COLORS.light[1], COLORS.light[2]);
    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.text(empresaInfo.nome || "A.R CONSERTOS", margin, 13);
    doc.setFontSize(9.5);
    doc.setFont("helvetica", "normal");
    doc.text("TÉCNICO ELETRODOMÉSTICOS · INVERTER", margin, 20);
    doc.text(`${empresaInfo.endereco || "Itabaiana/SE"} · ${empresaInfo.telefone || "(79) 99944-6596"}`, margin, 25.5);
    doc.text(empresaInfo.email || "@A.RCONSERTOS", margin, 31);

    doc.setTextColor(COLORS.accent[0], COLORS.accent[1], COLORS.accent[2]);
    doc.setFontSize(15);
    doc.setFont("helvetica", "bold");
    doc.text(`O.S. #${order.order_id.slice(0, 8).toUpperCase()}`, pageW - margin, 17.5, { align: "right" });
    doc.setTextColor(COLORS.light[0], COLORS.light[1], COLORS.light[2]);
    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.text(`Emitido em: ${new Date().toLocaleDateString("pt-BR")}`, pageW - margin, 24.5, { align: "right" });
    doc.text(`Pedido: ${new Date(order.order_created_at).toLocaleDateString("pt-BR")}`, pageW - margin, 30.5, { align: "right" });
  };

  addHeader();

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > maxContentY) {
      doc.addPage();
      addHeader();
      y = contentTop;
      return true;
    }
    return false;
  };

  let sectionNum = 0;

  const addSectionTitle = (title: string, minContentHeight = 20) => {
    ensureSpace(minContentHeight);
    sectionNum += 1;
    doc.setTextColor(COLORS.primary[0], COLORS.primary[1], COLORS.primary[2]);
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text(`${sectionNum}. ${title}`, margin, y);
    doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
    doc.setLineWidth(0.3);
    doc.line(margin, y + 2.5, pageW - margin, y + 2.5);
    y += 8;
  };

  /** Mede/posiciona um campo antes de desenhar (usado também para reservar bloco). */
  const layoutField = (value: string | number | null | undefined, indent = 0) => {
    const indentX = margin + indent;
    const valueText = value !== null && value !== undefined && String(value).trim() !== "" ? String(value) : "-";
    const valueX = indentX + 75;
    const maxW = pageW - margin - valueX;
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(valueText, maxW);
    const lineH = 5.0;
    const neededH = Math.max(lines.length * lineH, lineH) + 1.6;
    return { indentX, valueX, lines, neededH };
  };

  const addField = (label: string, value: string | number | null | undefined, indent = 0) => {
    const { indentX, valueX, lines, neededH } = layoutField(value, indent);

    ensureSpace(neededH);

    doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    doc.setFont("helvetica", "bold");
    doc.text(`${label}:`, indentX, y);
    doc.setFont("helvetica", "normal");
    doc.text(lines, valueX, y);
    y += neededH;
  };

  // ─── 1. DADOS DO CLIENTE ───
  addSectionTitle("DADOS DO CLIENTE", 36);
  addField("Nome", cliente.nome);
  if (cliente.cpf) addField("CPF/CNPJ", cliente.cpf);
  addField("Telefone", cliente.telefone || cliente.whatsapp);
  if (cliente.email) addField("E-mail", cliente.email);
  if (cliente.endereco) addField("Endereço", cliente.endereco);
  y += 6;

  // ─── 2. IDENTIFICAÇÃO DO EQUIPAMENTO / PRODUTO ───
  addSectionTitle("IDENTIFICAÇÃO DO EQUIPAMENTO / PRODUTO", 36);
  order.items.forEach((item) => {
    ensureSpace(24);
    if (item.item_type === "produto") {
      addField("Produto", item.item_name);
      addField("Categoria", item.item_product_category);
      addField("Condição", item.item_product_condition);
      addField("Quantidade", item.item_quantity);
      addField("Preço unitário", item.item_price ? `R$ ${Number(item.item_price).toFixed(2).replace(".", ",")}` : "-");
    } else {
      addField("Serviço", item.item_name);
      addField("Tipo", item.item_service_type === "inverter" ? "Inverter" : "Convencional");
      addField("Descrição do problema", item.item_problem_description || "Não informado");
      addField("Data/hora solicitada", item.item_scheduled_date ? new Date(item.item_scheduled_date).toLocaleString("pt-BR") : "-");
    }
    y += 5;
  });
  y += 3;

  // ─── 3. DIAGNÓSTICO TÉCNICO ───
  const hasService = order.items.some(i => i.item_type === "servico");
  if (hasService) {
    addSectionTitle("DIAGNÓSTICO TÉCNICO", 34);
    order.items.filter(i => i.item_type === "servico").forEach(item => {
      const dx = margin;
      const diagX = dx + 32;
      const diagText = item.item_diagnosis || "Não informado";
      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      const lines = doc.splitTextToSize(diagText, pageW - margin * 2 - 32);
      const neededH = lines.length * 5.0 + 3;
      // Item + diagnóstico juntos (não quebra o rótulo do texto)
      ensureSpace(layoutField(item.item_name).neededH + neededH);
      addField("Item", item.item_name);
      doc.setFontSize(10);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
      doc.text("Diagnóstico:", dx, y);
      doc.setFont("helvetica", "normal");
      doc.text(lines, diagX, y);
      y += neededH;
    });
    y += 5;
  }

  // ─── 4. ORÇAMENTO ───
  addSectionTitle("ORÇAMENTO", 40);

  const tableData = order.items.map(item => {
    const isSvc = item.item_type === "servico";
    const valor = item.item_price ? `R$ ${Number(item.item_price * item.item_quantity).toFixed(2).replace(".", ",")}` : "-";
    const pgto = isSvc ? (item.item_payment_status || "Pendente") : "Pago na compra";
    return [
      item.item_name,
      isSvc ? (item.item_service_type === "inverter" ? "Inverter" : "Convencional") : (item.item_product_condition || "Produto"),
      String(item.item_quantity),
      valor,
      pgto,
    ];
  });

  ensureSpace(32);
  autoTable(doc, {
    startY: y,
    head: [["Item", "Tipo", "Qtd", "Valor", "Pagamento"]],
    body: tableData,
    theme: "grid",
    margin: { top: contentTop, bottom: marginBottom, left: margin, right: margin },
    headStyles: {
      fillColor: COLORS.primary,
      textColor: COLORS.light,
      fontSize: 9.5,
      fontStyle: "bold",
      cellPadding: 3,
    },
    styles: {
      fontSize: 9.5,
      cellPadding: 3,
      valign: "middle" as const,
      textColor: COLORS.dark,
    },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) {
        addHeader();
      }
    },
  });

  y = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 7 : y + 22;

  ensureSpace(26);
  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Subtotal: R$ ${Number(order.order_total).toFixed(2).replace(".", ",")}`, pageW - margin - 58, y);
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text(`TOTAL: R$ ${Number(order.order_total).toFixed(2).replace(".", ",")}`, pageW - margin - 58, y);
  y += 6.5;

  doc.setFont("helvetica", "bold");
  doc.text("Forma de pagamento:", margin, y);
  doc.setFont("helvetica", "normal");
  doc.text(` ${order.order_payment_method ? order.order_payment_method.toUpperCase() : "A combinar"}`, margin + 40, y);
  y += 8;

  // ─── 5. AUTORIZAÇÃO DO CLIENTE ───
  addSectionTitle("AUTORIZAÇÃO DO CLIENTE", 42);
  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(9.5);
  doc.setFont("helvetica", "normal");
  const authText = "Declaro que tive acesso ao orçamento e autorizo a execução do serviço conforme registrado nesta Ordem de Serviço. Estou ciente de que o prazo de garantia começa a contar a partir da data de conclusão do serviço.";
  const authLines = doc.splitTextToSize(authText, pageW - margin * 2);
  doc.text(authLines, margin, y);
  y += authLines.length * 4.8 + 4;

  doc.setFontSize(9);
  doc.setFont("helvetica", "italic");
  doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
  doc.text("Nome: ________________________________  CPF: ________________________________", margin, y);
  y += 6;
  doc.text("Assinatura: _________________________  Data: ___/___/_______  Hora: ___:___", margin, y);
  y += 8;

  // ─── 6. SERVIÇO REALIZADO ───
  const completedItems = order.items.filter(i => i.status === "concluido" || i.status === "pronto" || i.status === "entregue" || order.order_status === "concluido");
  if (completedItems.length > 0) {
    const completedItemHeight = (item: PDFOrderItem) => {
      let h = layoutField(item.item_name).neededH;
      h += layoutField(item.item_diagnosis || "Serviço realizado conforme diagnóstico").neededH;
      if (item.item_type === "servico") {
        h += layoutField(item.item_completed_at ? new Date(item.item_completed_at).toLocaleDateString("pt-BR") : "-").neededH;
        h += layoutField("A.R Consertos").neededH;
      }
      return h + 3;
    };
    // Reserva o título (8mm) + o primeiro item inteiro: se não couber no que
    // resta da página, o título desce junto com o conteúdo (não fica órfão).
    addSectionTitle("SERVIÇO REALIZADO", 8 + completedItemHeight(completedItems[0]));
    completedItems.forEach(item => {
      ensureSpace(completedItemHeight(item));
      addField("Item", item.item_name);
      addField("Descrição do serviço", item.item_diagnosis || "Serviço realizado conforme diagnóstico");
      if (item.item_type === "servico") {
        addField("Data conclusão", item.item_completed_at ? new Date(item.item_completed_at).toLocaleDateString("pt-BR") : "-");
        addField("Técnico", "A.R Consertos");
      }
      y += 3;
    });
    y += 4;
  }

  // ─── 7. TESTE FINAL (só serviços) ───
  if (hasService) {
    addSectionTitle("TESTE FINAL", 44);
    doc.setFontSize(10);
    doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    const svcItems = order.items.filter(i => i.item_type === "servico");
    const tests = [
      { label: "Equipamento ligado após reparo", key: "teste_equipamento_ligado" },
      { label: "Função principal testada", key: "teste_funcao_principal" },
      { label: "Funções secundárias testadas", key: "teste_funcoes_secundarias" },
      { label: "Peças substituídas testadas", key: "teste_pecas_substituidas" },
      { label: "Equipamento funcionando normalmente", key: "teste_funcionando_normalmente" },
    ];
    tests.forEach(t => {
      const checked = svcItems.some(i => (i as PDFOrderItem)[t.key as keyof PDFOrderItem] === true);
      doc.text(`[${checked ? "X" : " "}] ${t.label}`, margin, y);
      y += 5.5;
    });
    y += 6;
  }

  // ─── 8. CONDIÇÕES DE GARANTIA ───
  addSectionTitle("CONDIÇÕES DE GARANTIA", 60);

  const certBoxH = 28;
  ensureSpace(certBoxH + 4);
  doc.setFillColor(245, 255, 245);
  doc.setDrawColor(COLORS.success[0], COLORS.success[1], COLORS.success[2]);
  doc.setLineWidth(0.4);
  doc.roundedRect(margin, y, pageW - margin * 2, certBoxH, 2.5, 2.5, "FD");

  doc.setTextColor(COLORS.success[0], COLORS.success[1], COLORS.success[2]);
  doc.setFontSize(10.5);
  doc.setFont("helvetica", "bold");
  doc.text("CERTIFICADO DE GARANTIA", margin + 4, y + 6);

  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text("Prazo: 90 (noventa) dias a partir da data de conclusão do serviço.", margin + 4, y + 12);
  doc.text("Cobertura: mesmo defeito reparado, peças substituídas e mão de obra.", margin + 4, y + 17.5);
  doc.text("Para acionar: apresente este documento ou informe o número da O.S.", margin + 4, y + 23);
  y += certBoxH + 4;

  const legalText = "A A.R. Consertos observará a garantia legal aplicável aos serviços realizados, respeitando os direitos assegurados pelo Código de Defesa do Consumidor [Lei nº 8.078/1990, art. 26, II - prazo de 90 dias]. Danos decorrentes de queda, impacto, mau uso, instalação inadequada, ligação elétrica inadequada, sobretensão, líquidos, umidade, oxidação, intervenção ou reparo por terceiros serão submetidos à avaliação técnica. Nenhum serviço adicional com custo será realizado sem prévia autorização.";
  doc.setFontSize(8.2);
  doc.setFont("helvetica", "normal");
  const legalLines = doc.splitTextToSize(legalText, pageW - margin * 2);
  const legalH = legalLines.length * 3.9 + 4;

  ensureSpace(legalH + 3);
  doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
  doc.setLineWidth(0.2);
  doc.line(margin, y, pageW - margin, y);
  y += 4;

  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(8.2);
  doc.setFont("helvetica", "normal");
  doc.text(legalLines, margin, y);
  y += legalH + 2;

  // ─── 9. ENTREGA DO EQUIPAMENTO (só serviços) ───
  if (hasService) {
    addSectionTitle("ENTREGA DO EQUIPAMENTO", 54);
    const svcForEntrega = order.items.filter(i => i.item_type === "servico");
    const entregaChecks = [
      { label: "Equipamento entregue", key: "entrega_equipamento_entregue" },
      { label: "Acessórios conferidos", key: "entrega_acessorios_conferidos" },
      { label: "Equipamento testado", key: "entrega_equipamento_testado" },
      { label: "Pagamento registrado", key: "entrega_pagamento_registrado" },
      { label: "Ordem de Serviço enviada ao cliente", key: "entrega_os_enviada" },
      { label: "Condições de garantia disponibilizadas", key: "entrega_garantia_disponibilizada" },
    ];
    doc.setFontSize(10);
    doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    entregaChecks.forEach(item => {
      const checked = svcForEntrega.some(i => (i as PDFOrderItem)[item.key as keyof PDFOrderItem] === true);
      doc.text(`[${checked ? "X" : " "}] ${item.label}`, margin, y);
      y += 5.5;
    });
    y += 3;
    const firstSvc = svcForEntrega[0];
    const entregaData = firstSvc?.entrega_data || null;
    const entregaHora = firstSvc?.entrega_hora || null;
    doc.text(`Data de entrega: ${entregaData || "___/___/_______"}  Hora: ${entregaHora || "___:___"}`, margin, y);
    y += 7;
  }

  // ─── 10. ASSINATURAS ───
  addSectionTitle("ASSINATURAS", 36);
  ensureSpace(26);
  const sigW = (pageW - margin * 2 - 10) / 2;

  doc.setLineDashPattern([], 0);
  doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
  doc.setLineWidth(0.3);
  doc.line(margin, y + 11, margin + sigW, y + 11);
  doc.setFontSize(9);
  doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
  doc.text("Técnico Responsável", margin, y + 15.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(COLORS.accent[0], COLORS.accent[1], COLORS.accent[2]);
  doc.text("A.R Consertos", margin, y + 20);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
  doc.line(margin + sigW + 10, y + 11, margin + sigW * 2 + 10, y + 11);
  doc.text("Cliente", margin + sigW + 10, y + 15.5);
  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.text(cliente.nome, margin + sigW + 10, y + 20);

  y += 26;

  // ─── 11. REGISTRO FOTOGRÁFICO (fotos salvas do serviço/produto) ───
  drawPhotoGallery({
    doc,
    photos,
    pageW,
    margin,
    getY: () => y,
    setY: (v) => {
      y = v;
    },
    ensureSpace,
    addSectionTitle,
  });

  // ─── 12. CANHOTO DESTACÁVEL ───
  ensureSpace(32);
  doc.setDrawColor(COLORS.accent[0], COLORS.accent[1], COLORS.accent[2]);
  doc.setLineWidth(0.4);
  doc.setLineDashPattern([2.5, 2], 0);
  doc.line(margin, y, pageW - margin, y);
  doc.setLineDashPattern([], 0);

  doc.setFillColor(255, 245, 245);
  doc.setDrawColor(COLORS.accent[0], COLORS.accent[1], COLORS.accent[2]);
  doc.setLineWidth(0.4);
  doc.rect(margin, y + 3, pageW - margin * 2, 19, "FD");

  doc.setTextColor(COLORS.accent[0], COLORS.accent[1], COLORS.accent[2]);
  doc.setFontSize(10);
  doc.setFont("helvetica", "bold");
  doc.text("CANHOTO - RECORTAR", margin + 4, y + 8.2);
  doc.setFontSize(8.5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  const canhotoLeftMax = pageW - margin * 2 - 8 - 46;
  doc.text(
    fitTextToWidth(doc, `O.S.: ${order.order_id.slice(0, 8).toUpperCase()}`, canhotoLeftMax, 8.5),
    margin + 4,
    y + 13.8
  );
  doc.text(
    fitTextToWidth(doc, `Cliente: ${cliente.nome}`, canhotoLeftMax, 8.5),
    margin + 4,
    y + 19
  );
  doc.setFontSize(8.5);
  doc.text(`Data: ${new Date().toLocaleDateString("pt-BR")}`, pageW - margin - 4, y + 13.8, { align: "right" });
  doc.text(`Total: R$ ${Number(order.order_total).toFixed(2).replace(".", ",")}`, pageW - margin - 4, y + 19, { align: "right" });

  // ─── NUMERAÇÃO DE PÁGINAS E RODAPÉ (com margem bottom fixa) ───
  const pageCount = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
    doc.setLineWidth(0.2);
    doc.line(margin, pageH - 11.5, pageW - margin, pageH - 11.5);

    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
    doc.text(
      "A.R Consertos · Documento de controle e garantia do cliente",
      margin,
      pageH - 5.5
    );
    doc.text(
      `Página ${i} de ${pageCount}`,
      pageW - margin,
      pageH - 5.5,
      { align: "right" }
    );
  }

  // Quando chamado pela API, devolve os bytes em vez de baixar no browser.
  if (opts?.download === false) {
    return new Uint8Array(doc.output("arraybuffer") as ArrayBuffer);
  }

  doc.save(`OS-${order.order_id.slice(0, 8).toUpperCase()}.pdf`);
}

export async function generateSingleItemOSPDF(
  order: PDFOrder,
  item: PDFOrderItem,
  cliente: PDFCliente,
  empresaInfo: { nome: string; cnpj: string; endereco: string; telefone: string; email: string; site: string }
) {
  const [{ jsPDF: JsPDF }, autoTableModule] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableModule.default;

  // Fotos salvas no item (Dados do Serviço/Produto)
  const itemPhotos = (item.item_product_images || []).filter(
    (u): u is string => typeof u === "string" && u.trim().length > 0
  );
  const photos = await loadPhotosForPdf(
    itemPhotos.map((url) => ({ url, caption: item.item_name || "" }))
  );

  const doc = new JsPDF({ unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 15;
  const headerHeight = 38;
  const contentTop = 46;
  const marginBottom = 20;
  const maxContentY = pageH - marginBottom;
  let y = contentTop;

  const accent: [number, number, number] = item.item_type === "servico"
    ? (item.item_service_type === "inverter" ? [139, 92, 246] : COLORS.accent)
    : COLORS.gold;

  const isService = item.item_type === "servico";

  // Total do ITEM (não do pedido inteiro) — usado no orçamento e no canhoto
  const itemTotalNumber = item.item_price
    ? Number(item.item_price) * Number(item.item_quantity || 1)
    : 0;
  const itemTotalLabel = item.item_price
    ? `R$ ${itemTotalNumber.toFixed(2).replace(".", ",")}`
    : "A definir";

  const addHeader = () => {
    doc.setFillColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    doc.rect(0, 0, pageW, headerHeight, "F");

    doc.setTextColor(COLORS.light[0], COLORS.light[1], COLORS.light[2]);
    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.text(empresaInfo.nome || "A.R CONSERTOS", margin, 13);
    doc.setFontSize(9.5);
    doc.setFont("helvetica", "normal");
    doc.text("TÉCNICO ELETRODOMÉSTICOS · INVERTER", margin, 20);
    doc.text(`${empresaInfo.endereco || "Itabaiana/SE"} · ${empresaInfo.telefone || "(79) 99944-6596"}`, margin, 25.5);
    doc.text(empresaInfo.email || "@A.RCONSERTOS", margin, 31);

    doc.setTextColor(accent[0], accent[1], accent[2]);
    doc.setFontSize(15);
    doc.setFont("helvetica", "bold");
    doc.text(`O.S. #${order.order_id.slice(0, 8).toUpperCase()}`, pageW - margin, 17.5, { align: "right" });
    doc.setTextColor(COLORS.light[0], COLORS.light[1], COLORS.light[2]);
    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.text(`Emitido em: ${new Date().toLocaleDateString("pt-BR")}`, pageW - margin, 24.5, { align: "right" });
    doc.text(`Pedido: ${new Date(order.order_created_at).toLocaleDateString("pt-BR")}`, pageW - margin, 30.5, { align: "right" });
  };

  addHeader();

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > maxContentY) {
      doc.addPage();
      addHeader();
      y = contentTop;
      return true;
    }
    return false;
  };

  let secCount = 0;

  const addSectionTitle = (title: string, minContentHeight = 20) => {
    ensureSpace(minContentHeight);
    secCount += 1;
    doc.setTextColor(COLORS.primary[0], COLORS.primary[1], COLORS.primary[2]);
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text(`${secCount}. ${title}`, margin, y);
    doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
    doc.setLineWidth(0.3);
    doc.line(margin, y + 2.5, pageW - margin, y + 2.5);
    y += 8;
  };

  /** Mede/posiciona um campo antes de desenhar (usado também para reservar bloco). */
  const layoutField = (value: string | number | null | undefined) => {
    const valueText = value !== null && value !== undefined && String(value).trim() !== "" ? String(value) : "-";
    const valueX = margin + 75;
    const maxW = pageW - margin - valueX;
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(valueText, maxW);
    const lineH = 5.0;
    const neededH = Math.max(lines.length * lineH, lineH) + 1.6;
    return { valueX, lines, neededH };
  };

  const addField = (label: string, value: string | number | null | undefined) => {
    const { valueX, lines, neededH } = layoutField(value);

    ensureSpace(neededH);

    doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    doc.setFont("helvetica", "bold");
    doc.text(`${label}:`, margin, y);
    doc.setFont("helvetica", "normal");
    doc.text(lines, valueX, y);
    y += neededH;
  };

  // ─── 1. DADOS DO CLIENTE ───
  addSectionTitle("DADOS DO CLIENTE", 36);
  addField("Nome", cliente.nome);
  if (cliente.cpf) addField("CPF/CNPJ", cliente.cpf);
  addField("Telefone", cliente.telefone || cliente.whatsapp);
  if (cliente.email) addField("E-mail", cliente.email);
  if (cliente.endereco) addField("Endereço", cliente.endereco);
  y += 6;

  // ─── 2. IDENTIFICAÇÃO DO EQUIPAMENTO ───
  addSectionTitle("IDENTIFICAÇÃO DO EQUIPAMENTO", 36);
  addField("Item", item.item_name);
  addField("Tipo", isService ? (item.item_service_type === "inverter" ? "Inverter" : "Convencional") : (item.item_product_condition || "Produto"));
  addField("Categoria", item.item_product_category);
  addField("Quantidade", item.item_quantity);
  const valor = item.item_price
    ? `R$ ${Number(item.item_price * item.item_quantity).toFixed(2).replace(".", ",")}`
    : "Preço a definir";
  addField("Valor", valor);
  addField("Pagamento", isService ? (item.item_payment_status || "Pendente") : "Pago na compra");

  if (isService) {
    addField("Defeito informado pelo cliente", item.item_problem_description || "Não informado");
    addField("Data/hora solicitada", item.item_scheduled_date ? new Date(item.item_scheduled_date).toLocaleString("pt-BR") : "-");
  }
  y += 5;

  // ─── 3. DIAGNÓSTICO ───
  if (isService && item.item_diagnosis) {
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    const diagLines = doc.splitTextToSize(item.item_diagnosis, pageW - margin * 2);
    const neededH = diagLines.length * 5.0 + 3;
    addSectionTitle("DIAGNÓSTICO TÉCNICO", 8 + neededH);
    doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    doc.text(diagLines, margin, y);
    y += neededH + 5;
  }

  // ─── 4. ORÇAMENTO ───
  addSectionTitle("ORÇAMENTO", 40);
  const tableData = [[
    item.item_name,
    isService ? (item.item_service_type === "inverter" ? "Inverter" : "Convencional") : (item.item_product_condition || "Produto"),
    String(item.item_quantity),
    item.item_price ? `R$ ${Number(item.item_price * item.item_quantity).toFixed(2).replace(".", ",")}` : "-",
    isService ? (item.item_payment_status || "Pendente") : "Pago na compra",
  ]];

  ensureSpace(32);
  autoTable(doc, {
    startY: y,
    head: [["Item", "Tipo", "Qtd", "Valor", "Pagamento"]],
    body: tableData,
    theme: "grid",
    margin: { top: contentTop, bottom: marginBottom, left: margin, right: margin },
    headStyles: {
      fillColor: COLORS.primary,
      textColor: COLORS.light,
      fontSize: 9.5,
      fontStyle: "bold",
      cellPadding: 3,
    },
    styles: {
      fontSize: 9.5,
      cellPadding: 3,
      valign: "middle" as const,
      textColor: COLORS.dark,
    },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) {
        addHeader();
      }
    },
  });

  y = (doc as any).lastAutoTable?.finalY ? (doc as any).lastAutoTable.finalY + 7 : y + 22;

  ensureSpace(26);
  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text(`Subtotal: ${itemTotalLabel}`, pageW - margin - 58, y);
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text(`TOTAL: ${itemTotalLabel}`, pageW - margin - 58, y);
  y += 8;

  // ─── 5. AUTORIZAÇÃO ───
  addSectionTitle("AUTORIZAÇÃO DO CLIENTE", 42);
  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(9.5);
  doc.setFont("helvetica", "normal");
  const authText = "Declaro que tive acesso ao orçamento e autorizo a execução do serviço conforme registrado nesta Ordem de Serviço. Estou ciente de que o prazo de garantia começa a contar a partir da data de conclusão do serviço.";
  const authLines = doc.splitTextToSize(authText, pageW - margin * 2);
  doc.text(authLines, margin, y);
  y += authLines.length * 4.8 + 4;

  doc.setFontSize(9);
  doc.setFont("helvetica", "italic");
  doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
  doc.text("Nome: ________________________________  CPF: ________________________________", margin, y);
  y += 6;
  doc.text("Assinatura: _________________________  Data: ___/___/_______  Hora: ___:___", margin, y);
  y += 8;

  // ─── 6. SERVIÇO REALIZADO ───
  if (item.status === "concluido" || item.status === "pronto" || item.status === "entregue" || order.order_status === "concluido") {
    const descricaoServico = item.item_diagnosis || "Serviço realizado conforme diagnóstico";
    const dataConclusao = item.item_completed_at ? new Date(item.item_completed_at).toLocaleDateString("pt-BR") : null;
    // Reserva título (8mm) + seção inteira: se não couber no fim da página,
    // tudo desce junto para a próxima página (título não fica órfão).
    const blocoServico =
      layoutField(descricaoServico).neededH +
      (dataConclusao ? layoutField(dataConclusao).neededH : 0) +
      layoutField("A.R Consertos").neededH +
      4;
    addSectionTitle("SERVIÇO REALIZADO", 8 + blocoServico);
    addField("Descrição do serviço", descricaoServico);
    if (dataConclusao) {
      addField("Data conclusão", dataConclusao);
    }
    addField("Técnico", "A.R Consertos");
    y += 4;
  }

  // ─── 7. TESTE FINAL (só serviços) ───
  if (isService) {
    addSectionTitle("TESTE FINAL", 44);
    doc.setFontSize(10);
    doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    const singleTests = [
      { label: "Equipamento ligado após reparo", key: "teste_equipamento_ligado" },
      { label: "Função principal testada", key: "teste_funcao_principal" },
      { label: "Funções secundárias testadas", key: "teste_funcoes_secundarias" },
      { label: "Peças substituídas testadas", key: "teste_pecas_substituidas" },
      { label: "Equipamento funcionando normalmente", key: "teste_funcionando_normalmente" },
    ];
    singleTests.forEach(t => {
      const checked = (item as PDFOrderItem)[t.key as keyof PDFOrderItem] === true;
      doc.text(`[${checked ? "X" : " "}] ${t.label}`, margin, y);
      y += 5.5;
    });
    y += 6;
  }

  // ─── 8. CONDIÇÕES DE GARANTIA ───
  addSectionTitle("CONDIÇÕES DE GARANTIA", 60);

  const certBoxH = 28;
  ensureSpace(certBoxH + 4);
  doc.setFillColor(245, 255, 245);
  doc.setDrawColor(COLORS.success[0], COLORS.success[1], COLORS.success[2]);
  doc.setLineWidth(0.4);
  doc.roundedRect(margin, y, pageW - margin * 2, certBoxH, 2.5, 2.5, "FD");

  doc.setTextColor(COLORS.success[0], COLORS.success[1], COLORS.success[2]);
  doc.setFontSize(10.5);
  doc.setFont("helvetica", "bold");
  doc.text("CERTIFICADO DE GARANTIA", margin + 4, y + 6);

  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text("Prazo: 90 (noventa) dias a partir da data de conclusão do serviço.", margin + 4, y + 12);
  doc.text("Cobertura: mesmo defeito reparado, peças substituídas e mão de obra.", margin + 4, y + 17.5);
  doc.text("Para acionar: apresente este documento ou informe o número da O.S.", margin + 4, y + 23);
  y += certBoxH + 4;

  const legalText = "A A.R. Consertos observará a garantia legal aplicável aos serviços realizados, respeitando os direitos assegurados pelo Código de Defesa do Consumidor [Lei nº 8.078/1990, art. 26, II - prazo de 90 dias]. Danos decorrentes de queda, impacto, mau uso, instalação inadequada, ligação elétrica inadequada, sobretensão, líquidos, umidade, oxidação, intervenção ou reparo por terceiros serão submetidos à avaliação técnica. Nenhum serviço adicional com custo será realizado sem prévia autorização.";
  doc.setFontSize(8.2);
  doc.setFont("helvetica", "normal");
  const legalLines = doc.splitTextToSize(legalText, pageW - margin * 2);
  const legalH = legalLines.length * 3.9 + 4;

  ensureSpace(legalH + 3);
  doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
  doc.setLineWidth(0.2);
  doc.line(margin, y, pageW - margin, y);
  y += 4;

  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(8.2);
  doc.setFont("helvetica", "normal");
  doc.text(legalLines, margin, y);
  y += legalH + 2;

  // ─── 9. ENTREGA (só serviços) ───
  if (isService) {
    addSectionTitle("ENTREGA DO EQUIPAMENTO", 54);
    doc.setFontSize(10);
    doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
    const singleEntrega = [
      { label: "Equipamento entregue", key: "entrega_equipamento_entregue" },
      { label: "Acessórios conferidos", key: "entrega_acessorios_conferidos" },
      { label: "Equipamento testado", key: "entrega_equipamento_testado" },
      { label: "Pagamento registrado", key: "entrega_pagamento_registrado" },
      { label: "Ordem de Serviço enviada ao cliente", key: "entrega_os_enviada" },
      { label: "Condições de garantia disponibilizadas", key: "entrega_garantia_disponibilizada" },
    ];
    singleEntrega.forEach(ent => {
      const checked = (item as PDFOrderItem)[ent.key as keyof PDFOrderItem] === true;
      doc.text(`[${checked ? "X" : " "}] ${ent.label}`, margin, y);
      y += 5.5;
    });
    y += 3;
    doc.text(`Data de entrega: ${item.entrega_data || "___/___/_______"}  Hora: ${item.entrega_hora || "___:___"}`, margin, y);
    y += 7;
  }

  // ─── 10. ASSINATURAS ───
  addSectionTitle("ASSINATURAS", 36);
  ensureSpace(26);
  const sigW = (pageW - margin * 2 - 10) / 2;

  doc.setLineDashPattern([], 0);
  doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
  doc.setLineWidth(0.3);
  doc.line(margin, y + 11, margin + sigW, y + 11);
  doc.setFontSize(9);
  doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
  doc.text("Técnico Responsável", margin, y + 15.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(accent[0], accent[1], accent[2]);
  doc.text("A.R Consertos", margin, y + 20);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
  doc.line(margin + sigW + 10, y + 11, margin + sigW * 2 + 10, y + 11);
  doc.text("Cliente", margin + sigW + 10, y + 15.5);
  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.text(cliente.nome, margin + sigW + 10, y + 20);

  y += 26;

  // ─── 11. REGISTRO FOTOGRÁFICO (fotos salvas do item) ───
  drawPhotoGallery({
    doc,
    photos,
    pageW,
    margin,
    getY: () => y,
    setY: (v) => {
      y = v;
    },
    ensureSpace,
    addSectionTitle,
  });

  // ─── 12. CANHOTO ───
  ensureSpace(32);
  doc.setDrawColor(accent[0], accent[1], accent[2]);
  doc.setLineWidth(0.4);
  doc.setLineDashPattern([2.5, 2], 0);
  doc.line(margin, y, pageW - margin, y);
  doc.setLineDashPattern([], 0);

  doc.setFillColor(255, 245, 245);
  doc.setDrawColor(accent[0], accent[1], accent[2]);
  doc.setLineWidth(0.4);
  doc.rect(margin, y + 3, pageW - margin * 2, 19, "FD");

  doc.setTextColor(accent[0], accent[1], accent[2]);
  doc.setFontSize(10);
  doc.setFont("helvetica", "bold");
  doc.text("CANHOTO - RECORTAR", margin + 4, y + 8.2);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(COLORS.dark[0], COLORS.dark[1], COLORS.dark[2]);
  doc.setFontSize(8.5);
  const singleCanhotoLeftMax = pageW - margin * 2 - 8 - 46;
  doc.text(
    fitTextToWidth(
      doc,
      `O.S.: ${order.order_id.slice(0, 8).toUpperCase()} | Item: ${item.item_name}`,
      singleCanhotoLeftMax,
      8.5
    ),
    margin + 4,
    y + 13.8
  );
  doc.text(
    fitTextToWidth(doc, `Cliente: ${cliente.nome}`, singleCanhotoLeftMax, 8.5),
    margin + 4,
    y + 19
  );
  doc.setFontSize(8.5);
  doc.text(`Data: ${new Date().toLocaleDateString("pt-BR")}`, pageW - margin - 4, y + 13.8, { align: "right" });
  doc.text(`Total: ${itemTotalLabel}`, pageW - margin - 4, y + 19, { align: "right" });

  // ─── NUMERAÇÃO DE PÁGINAS E RODAPÉ (com margem bottom fixa) ───
  const pageCount = (doc as any).internal.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setDrawColor(COLORS.border[0], COLORS.border[1], COLORS.border[2]);
    doc.setLineWidth(0.2);
    doc.line(margin, pageH - 11.5, pageW - margin, pageH - 11.5);

    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(COLORS.muted[0], COLORS.muted[1], COLORS.muted[2]);
    doc.text(
      "A.R Consertos · Documento de controle e garantia da O.S.",
      margin,
      pageH - 5.5
    );
    doc.text(
      `Página ${i} de ${pageCount}`,
      pageW - margin,
      pageH - 5.5,
      { align: "right" }
    );
  }

  const itemSufix = isService
    ? (item.item_service_type === "inverter" ? "INV" : "CONV")
    : "PROD";
  doc.save(`OS-${order.order_id.slice(0, 8).toUpperCase()}-${itemSufix}.pdf`);
}
