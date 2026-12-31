import { PDFDocument, PDFFont, PDFPage, rgb, type RGB } from "pdf-lib";

/**
 * Layout paginado compartilhado pelos geradores de OS em pdf-lib
 * (`generateAROSPDF` e `generatePartnerOSPDF`).
 *
 * Cada gerador fornece `addPage`, que cria uma página A4 já com fundo branco e
 * cabeçalho. O `PdfLayout` cuida do cursor vertical, quebras de página,
 * campos com quebra de linha, parágrafos e da galeria de fotos no final.
 */

export type RgbTuple = [number, number, number];

export const PDF_COLORS = {
  primary: [30, 58, 138] as RgbTuple,
  accent: [227, 6, 19] as RgbTuple,
  gold: [201, 168, 76] as RgbTuple,
  dark: [26, 26, 26] as RgbTuple,
  light: [248, 249, 252] as RgbTuple,
  border: [226, 232, 240] as RgbTuple,
  success: [34, 197, 94] as RgbTuple,
  warning: [245, 158, 16] as RgbTuple,
  muted: [140, 140, 140] as RgbTuple,
};

export function rgbFromArr(arr: RgbTuple): RGB {
  return rgb(arr[0] / 255, arr[1] / 255, arr[2] / 255);
}

/** Foto já normalizada (JPEG) para embutir no PDF. */
export interface PdfPhotoAsset {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface GalleryGroup {
  /** Título opcional acima do grupo (ex.: "ANTES DO SERVIÇO"). */
  title?: string;
  /** Prefixo da legenda de cada foto (ex.: "Antes"). */
  labelPrefix?: string;
  photos: PdfPhotoAsset[];
}

export interface PdfLayoutColors {
  primary: RgbTuple;
  border: RgbTuple;
  dark: RgbTuple;
  muted: RgbTuple;
  accent: RgbTuple;
  light: RgbTuple;
  success: RgbTuple;
}

export interface PdfLayoutOptions {
  doc: PDFDocument;
  pageWidth: number;
  pageHeight: number;
  font: PDFFont;
  fontBold: PDFFont;
  /** Cria uma página nova com fundo branco + cabeçalho. */
  addPage: () => { page: PDFPage; contentTop: number };
  margin?: number;
  /** Limite inferior do conteúdo (acima do rodapé). */
  bottomLimit?: number;
  colors?: PdfLayoutColors;
}

export function splitTextToLines(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number
): string[] {
  const source = String(text ?? "");
  const paragraphs = source.split(/\r?\n/);
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(test, size) > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length ? lines : [""];
}

export function truncateToWidth(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number
): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}…`, size) > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

export class PdfLayout {
  readonly doc: PDFDocument;
  readonly pageWidth: number;
  readonly pageHeight: number;
  readonly margin: number;
  readonly bottomLimit: number;
  readonly font: PDFFont;
  readonly fontBold: PDFFont;
  readonly colors: PdfLayoutColors;

  page!: PDFPage;
  y = 0;
  contentTop = 0;
  sectionNum = 0;

  private readonly addPage: () => { page: PDFPage; contentTop: number };

  constructor(opts: PdfLayoutOptions) {
    this.doc = opts.doc;
    this.pageWidth = opts.pageWidth;
    this.pageHeight = opts.pageHeight;
    this.margin = opts.margin ?? 15;
    this.bottomLimit = opts.bottomLimit ?? 26;
    this.font = opts.font;
    this.fontBold = opts.fontBold;
    this.addPage = opts.addPage;
    this.colors = opts.colors ?? PDF_COLORS;
    this.newPage();
  }

  get contentWidth(): number {
    return this.pageWidth - this.margin * 2;
  }

  newPage(): void {
    const { page, contentTop } = this.addPage();
    this.page = page;
    this.y = contentTop;
    this.contentTop = contentTop;
  }

  /** Garante `space` pontos disponíveis; cria página nova se necessário. */
  ensure(space: number, bottom: number = this.bottomLimit): boolean {
    if (this.y - space < bottom) {
      this.newPage();
      return true;
    }
    return false;
  }

  /** Título numerado de seção com linha divisória. */
  section(title: string, minContent = 28, bottom: number = this.bottomLimit): void {
    this.ensure(minContent + 18, bottom);
    this.sectionNum += 1;
    this.page.drawText(`${this.sectionNum}. ${title}`, {
      x: this.margin,
      y: this.y,
      size: 11.5,
      font: this.fontBold,
      color: rgbFromArr(this.colors.primary),
    });
    this.y -= 8;
    this.page.drawLine({
      start: { x: this.margin, y: this.y },
      end: { x: this.pageWidth - this.margin, y: this.y },
      thickness: 0.3,
      color: rgbFromArr(this.colors.border),
    });
    this.y -= 10;
  }

  drawText(
    text: string,
    x: number,
    y: number,
    options: { size?: number; font?: PDFFont; color?: RGB | RgbTuple; align?: "left" | "right" } = {}
  ): void {
    if (!text) return;
    const size = options.size ?? 9.5;
    const font = options.font ?? this.font;
    const colorArr = options.color ?? this.colors.dark;
    const color = Array.isArray(colorArr) ? rgbFromArr(colorArr) : colorArr;
    const drawX = options.align === "right" ? x - font.widthOfTextAtSize(text, size) : x;
    this.page.drawText(text, { x: drawX, y, size, font, color });
  }

  /** Campo "Label: valor" com quebra de linha e paginação. */
  field(
    label: string,
    value: string | number | null | undefined,
    opts: {
      labelWidth?: number;
      size?: number;
      lineHeight?: number;
      boldValue?: boolean;
      valueColor?: RgbTuple;
      gap?: number;
    } = {}
  ): void {
    const { labelWidth = 116, size = 9.5, lineHeight = 13, gap = 0.5 } = opts;
    const labelText = label.endsWith(":") ? label : `${label}:`;
    const raw = value === null || value === undefined ? "" : String(value);
    const valueText = raw.trim() !== "" ? raw : "—";
    const valueX = this.margin + labelWidth;
    const maxW = Math.max(40, this.pageWidth - this.margin - valueX);
    const valueFont = opts.boldValue ? this.fontBold : this.font;
    const lines = splitTextToLines(valueText, valueFont, size, maxW);

    lines.forEach((line, index) => {
      this.ensure(lineHeight);
      if (index === 0) {
        this.drawText(labelText, this.margin, this.y, { size, font: this.fontBold, color: this.colors.dark });
      }
      this.drawText(line, valueX, this.y, {
        size,
        font: valueFont,
        color: opts.valueColor ?? this.colors.dark,
      });
      this.y -= lineHeight;
    });
    this.y -= gap;
  }

  /** Parágrafo com quebra automática de linha e paginação. */
  paragraph(
    text: string,
    opts: {
      size?: number;
      lineHeight?: number;
      font?: PDFFont;
      color?: RgbTuple;
      x?: number;
      maxWidth?: number;
      gap?: number;
    } = {}
  ): void {
    const size = opts.size ?? 9.5;
    const lineHeight = opts.lineHeight ?? 13;
    const x = opts.x ?? this.margin;
    const maxWidth = opts.maxWidth ?? this.pageWidth - this.margin * 2 - (x - this.margin);
    const font = opts.font ?? this.font;
    const lines = splitTextToLines(text || "", font, size, maxWidth);
    for (const line of lines) {
      this.ensure(lineHeight);
      if (line) {
        this.drawText(line, x, this.y, { size, font, color: opts.color ?? this.colors.dark });
      }
      this.y -= lineHeight;
    }
    if (opts.gap) this.y -= opts.gap;
  }

  /**
   * Galeria de fotos (2 colunas) com legenda, usada no final do PDF.
   * Quebra de página automaticamente e repete o cabeçalho via `addPage`.
   * `reserveBottom` mantém espaço livre no fim da última página (ex.: canhoto).
   */
  async photoGallery(
    groups: GalleryGroup[],
    opts: { reserveBottom?: number } = {}
  ): Promise<void> {
    const usable = groups
      .map((g) => ({ ...g, photos: (g.photos || []).filter((p) => p && p.bytes?.length) }))
      .filter((g) => g.photos.length > 0);
    if (!usable.length) return;

    const bottom = this.bottomLimit + (opts.reserveBottom ?? 0);
    const cols = 2;
    const gap = 10;
    const colW = (this.contentWidth - gap * (cols - 1)) / cols;
    const cardPad = 4;
    const imageAreaH = 140;
    const captionH = 15;
    const rowH = cardPad * 2 + imageAreaH + captionH;
    const groupTitleH = 20;
    const rowGap = 16;

    const firstGroup = usable[0];
    this.section(
      "REGISTRO FOTOGRÁFICO",
      rowH + (firstGroup.title ? groupTitleH : 0) + rowGap,
      bottom
    );

    let photoIndex = 0;

    for (const group of usable) {
      const drawGroupTitle = (continued: boolean) => {
        if (!group.title) return;
        const label = continued ? `${group.title} (continuação)` : group.title;
        this.drawText(label, this.margin, this.y, {
          size: 10.5,
          font: this.fontBold,
          color: this.colors.primary,
        });
        this.y -= groupTitleH;
      };

      if (group.title) {
        this.ensure(groupTitleH + rowH + rowGap, bottom);
        drawGroupTitle(false);
      }

      for (let i = 0; i < group.photos.length; i += cols) {
        const rowPhotos = group.photos.slice(i, i + cols);
        const broke = this.ensure(rowH + rowGap, bottom);
        if (broke && group.title) drawGroupTitle(true);

        const rowTop = this.y;

        for (let c = 0; c < rowPhotos.length; c++) {
          const photo = rowPhotos[c];
          photoIndex += 1;
          const x = this.margin + c * (colW + gap);
          const cardBottom = rowTop - rowH;

          this.page.drawRectangle({
            x,
            y: cardBottom,
            width: colW,
            height: rowH,
            color: rgb(0.98, 0.98, 0.99),
            borderWidth: 0.5,
            borderColor: rgbFromArr(this.colors.border),
          });

          try {
            const image = await this.doc.embedJpg(photo.bytes);
            const availW = colW - cardPad * 2;
            const availH = imageAreaH - cardPad;
            const scale = Math.min(availW / photo.width, availH / photo.height);
            const drawW = photo.width * scale;
            const drawH = photo.height * scale;
            const imgX = x + (colW - drawW) / 2;
            // Região da imagem: do topo (rowTop - cardPad) até (rowTop - cardPad - availH)
            const imgY = rowTop - cardPad - (availH - drawH) / 2 - drawH;
            this.page.drawImage(image, { x: imgX, y: imgY, width: drawW, height: drawH });
          } catch (err) {
            console.warn("[osPdfLayout] Falha ao embutir foto no PDF:", (err as Error)?.message);
            const msg = "Imagem indisponível";
            const w = this.font.widthOfTextAtSize(msg, 9);
            this.drawText(msg, x + (colW - w) / 2, rowTop - cardPad - imageAreaH / 2, {
              size: 9,
              color: this.colors.muted,
            });
          }

          const prefix = group.labelPrefix ? `${group.labelPrefix} · ` : "";
          const caption = truncateToWidth(
            `${prefix}Foto ${photoIndex}`,
            this.fontBold,
            9,
            colW - cardPad * 2
          );
          const captionY = cardBottom + cardPad + 3;
          this.drawText(caption, x + cardPad, captionY, {
            size: 9,
            font: this.fontBold,
            color: this.colors.dark,
          });
        }

        this.y = rowTop - rowH - rowGap;
      }
    }
  }

  /**
   * Desenha o rodapé (linha + textos + "Página X de Y") em todas as páginas.
   */
  drawFooters(opts: {
    leftText: (pageIndex: number) => string;
    render?: (page: PDFPage, pageIndex: number, pageCount: number) => void;
  }): void {
    const pages = this.doc.getPages();
    const count = pages.length;
    const yLine = 13;
    const yText = 5.5;
    pages.forEach((page, i) => {
      page.drawLine({
        start: { x: this.margin, y: yLine },
        end: { x: this.pageWidth - this.margin, y: yLine },
        thickness: 0.2,
        color: rgbFromArr(this.colors.border),
      });
      page.drawText(opts.leftText(i), {
        x: this.margin,
        y: yText,
        size: 8,
        font: this.font,
        color: rgbFromArr(this.colors.muted),
      });
      const pageLabel = `Página ${i + 1} de ${count}`;
      page.drawText(pageLabel, {
        x: this.pageWidth - this.margin - this.font.widthOfTextAtSize(pageLabel, 8),
        y: yText,
        size: 8,
        font: this.font,
        color: rgbFromArr(this.colors.muted),
      });
      opts.render?.(page, i, count);
    });
  }
}
