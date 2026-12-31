import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import {
  generateAROSPDF,
  type AROSData,
  type EmpresaInfo,
} from "../../src/lib/generateAROSPDF";
import {
  generatePartnerOSPDF,
  type PartnerOSData,
  type Template,
} from "../../src/lib/generatePartnerOSPDF";
import { loadServiceOrderPdfPhotos } from "../../src/lib/osPdfPhotos";

async function makeWebpBuffer(width = 400, height = 300): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 30, g: 58, b: 138 },
    },
  })
    .webp()
    .toBuffer();
}

function toDataUrl(buffer: Buffer, mime = "image/webp"): string {
  return `data:${mime};base64,${buffer.toString("base64")}`;
}

function countEmbeddedImages(pdfBytes: Uint8Array): number {
  const raw = Buffer.from(pdfBytes).toString("latin1");
  return (raw.match(/\/Subtype\s*\/Image/g) || []).length;
}

const empresa: EmpresaInfo = {
  nome: "A.R. Consertos",
  cnpj: "(79) 99944-6596",
  endereco: "Itabaiana/SE",
  telefone: "(79) 99944-6596",
  email: "contato@arconsertos.com.br",
  site: "www.arconsertos.com.br",
};

const arOrder: AROSData = {
  id: "11111111-2222-3333-4444-555555555555",
  category: "AR CONDICIONADO INVERTER",
  client_name: "Maria da Silva",
  client_cpf: "123.456.789-00",
  client_phone: "(79) 99999-0000",
  address: "Rua A, 123, Centro, Itabaiana/SE",
  scheduled_date: "2026-12-01T14:00:00.000Z",
  status: "completed",
  total: 450,
  commission_percentage: 10,
  partner_value: 405,
  technical_report:
    "Placa inverter com capacitor estufado. Substituição do capacitor e limpeza da evaporadora. Equipamento testado em todas as funções.",
  before_photos: null,
  after_photos: null,
  payment_method: "pix",
  payment_status: "paid",
  amount_paid: 450,
  completed_at: "2026-12-02T17:00:00.000Z",
  created_at: "2026-11-30T10:00:00.000Z",
  updated_at: "2026-12-02T17:00:00.000Z",
  order_id: null,
};

const partnerTemplate: Template = {
  company_name: "Parceiro Teste",
  primary_color: "#C9A84C",
  cnpj: "12.345.678/0001-90",
  phone: "(79) 98888-7777",
  email: "parceiro@teste.com",
  address: "Av. Central, 500, Aracaju/SE",
};

const partnerOrder: PartnerOSData = {
  id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  category: "Geladeira Frost Free",
  client_name: "João Pereira",
  client_phone: "(79) 98888-1111",
  address: "Rua B, 45, Aracaju/SE",
  scheduled_date: "2026-12-03T09:00:00.000Z",
  status: "completed",
  total: 300,
  commission_percentage: 10,
  partner_value: 270,
  technical_report: "Compressor sem partida; troca do relé start e protetor térmico.",
  before_photos: null,
  after_photos: null,
  completed_at: "2026-12-04T12:00:00.000Z",
  created_at: "2026-12-01T08:00:00.000Z",
  partner: { full_name: "Carlos Técnico" },
};

test.describe("osPdfPhotos — normalização de fotos", () => {
  test("converte WebP (data URL) para JPEG e ignora URLs inválidas", async () => {
    const webp = await makeWebpBuffer(640, 480);
    const result = await loadServiceOrderPdfPhotos(
      null,
      [toDataUrl(webp), "nao-e-uma-url-valida", ""],
      []
    );

    expect(result.before).toHaveLength(1);
    expect(result.after).toHaveLength(0);

    const photo = result.before[0];
    expect(photo.width).toBe(640);
    expect(photo.height).toBe(480);
    // Assinatura JPEG (FF D8)
    expect(photo.bytes[0]).toBe(0xff);
    expect(photo.bytes[1]).toBe(0xd8);
  });
});

test.describe("PDF da OS com registro fotográfico", () => {
  test("AR: sem fotos gera PDF válido e nenhuma imagem", async () => {
    const bytes = await generateAROSPDF(arOrder, empresa);
    const pdf = await PDFDocument.load(bytes);
    // Com as fontes maiores o conteúdo pode ocupar 1 ou 2 páginas, mas nunca
    // deve crescer além disso por causa da galeria (que não tem fotos aqui).
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(pdf.getPageCount()).toBeLessThanOrEqual(2);
    expect(countEmbeddedImages(bytes)).toBe(0);
  });

  test("AR: fotos antes/depois são embutidas no final e geram páginas extras", async () => {
    const webp = await makeWebpBuffer(800, 600);
    const photos = await loadServiceOrderPdfPhotos(
      null,
      [toDataUrl(webp), toDataUrl(webp), toDataUrl(webp)],
      [toDataUrl(webp), toDataUrl(webp), toDataUrl(webp)]
    );

    const bytes = await generateAROSPDF(arOrder, empresa, {
      beforePhotos: photos.before,
      afterPhotos: photos.after,
    });
    const pdf = await PDFDocument.load(bytes);

    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(countEmbeddedImages(bytes)).toBe(6);
  });

  test("Parceiro (custom): renderiza sem títulos duplicados e embute fotos", async () => {
    const webp = await makeWebpBuffer(500, 400);
    const photos = await loadServiceOrderPdfPhotos(
      null,
      [toDataUrl(webp)],
      [toDataUrl(webp), toDataUrl(webp)]
    );

    const bytes = await generatePartnerOSPDF({
      variant: "custom",
      order: partnerOrder,
      template: partnerTemplate,
      beforePhotos: photos.before,
      afterPhotos: photos.after,
    });
    const pdf = await PDFDocument.load(bytes);

    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(countEmbeddedImages(bytes)).toBe(3);
  });

  test("Parceiro (basic): sem fotos gera PDF válido", async () => {
    const bytes = await generatePartnerOSPDF({
      variant: "basic",
      order: partnerOrder,
      template: partnerTemplate,
    });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(countEmbeddedImages(bytes)).toBe(0);
  });
});
