/**
 * Security Utilities - Sanitization & Validation
 * Uso: import { sanitizeInput, validateFileUpload, sanitizeHtml } from '@/lib/security'
 */

// ============================================================
// SANITIZAÇÃO DE TEXTO (XSS prevention)
// ============================================================

/**
 * Remove tags HTML e scripts perigosos
 * Mantém apenas texto seguro
 */
export function sanitizeHtml(input: string): string {
  return input
    .replace(/&/g, "&")
    .replace(/</g, "<")
    .replace(/>/g, ">")
    .replace(/"/g, '"')
    .replace(/'/g, "'")
    .replace(/\//g, "&#x2F;");
}

/**
 * Sanitiza input de texto simples (remove scripts, event handlers)
 * Para campos como nome, descrição, endereço
 */
export function sanitizeText(input: string, maxLength = 1000): string {
  if (!input) return "";
  return input
    .slice(0, maxLength)
    .replace(/[<>]/g, "") // Remove < >
    .replace(/javascript:/gi, "") // Remove javascript:
    .replace(/on\w+\s*=/gi, "") // Remove onClick=, onLoad=, etc.
    .replace(/data:/gi, "") // Remove data:
    .trim();
}

/**
 * Sanitiza CPF (apenas números)
 */
export function sanitizeCpf(input: string): string {
  return (input || "").replace(/\D/g, "").slice(0, 11);
}

/**
 * Sanitiza telefone (apenas números)
 */
export function sanitizePhone(input: string): string {
  return (input || "").replace(/\D/g, "").slice(0, 15);
}

/**
 * Sanitiza CEP (apenas números)
 */
export function sanitizeCep(input: string): string {
  return (input || "").replace(/\D/g, "").slice(0, 8);
}

/**
 * Sanitiza email (lowercase, trim)
 */
export function sanitizeEmail(input: string): string {
  return (input || "").toLowerCase().trim().slice(0, 254);
}

/**
 * Sanitiza valor monetário (string para centavos)
 */
export function sanitizeMoney(input: string): number {
  const cleaned = (input || "").replace(/[^\d.,]/g, "").replace(",", ".");
  const parsed = parseFloat(cleaned);
  return isNaN(parsed) ? 0 : Math.round(parsed * 100); // retorna centavos
}

// ============================================================
// VALIDAÇÃO DE ARQUIVOS (Upload security)
// ============================================================

// Tipos MIME permitidos (whitelist estrita)
export const ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

// Extensões permitidas
export const ALLOWED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".gif"] as const;

// Tamanho máximo (bytes) - 5MB default
export const MAX_FILE_SIZE = 5 * 1024 * 1024;

// Magic bytes (assinaturas de arquivo) - verificação real do conteúdo
const MAGIC_BYTES: Record<string, number[][]> = {
  "image/jpeg": [[0xFF, 0xD8, 0xFF]],
  "image/png": [[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]],
  "image/webp": [[0x52, 0x49, 0x46, 0x46]], // RIFF header
  "image/gif": [[0x47, 0x49, 0x46, 0x38, 0x37, 0x61], [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]], // GIF87a / GIF89a
};

export interface FileValidationResult {
  valid: boolean;
  error?: string;
  mimeType?: string;
  extension?: string;
}

/**
 * Valida arquivo no CLIENTE (antes de enviar)
 * Retorna erro se inválido
 */
export function validateFileClientSide(
  file: File,
  options: {
    maxSize?: number;
    allowedTypes?: readonly string[];
    allowedExtensions?: readonly string[];
  } = {}
): FileValidationResult {
  const maxSize = options.maxSize ?? MAX_FILE_SIZE;
  const allowedTypes = options.allowedTypes ?? ALLOWED_MIME_TYPES;
  const allowedExtensions = options.allowedExtensions ?? ALLOWED_EXTENSIONS;

  // 1. Tamanho
  if (file.size > maxSize) {
    return {
      valid: false,
      error: `Arquivo muito grande. Máximo: ${Math.round(maxSize / 1024 / 1024)}MB`,
    };
  }

  // 2. Tipo MIME (pelo menos o que o browser reporta)
  if (!allowedTypes.includes(file.type as any)) {
    return {
      valid: false,
      error: `Tipo de arquivo não permitido. Use: ${allowedTypes.join(", ")}`,
    };
  }

  // 3. Extensão
  const ext = "." + file.name.split(".").pop()?.toLowerCase();
  if (!allowedExtensions.includes(ext as any)) {
    return {
      valid: false,
      error: `Extensão não permitida. Use: ${allowedExtensions.join(", ")}`,
    };
  }

  return { valid: true, mimeType: file.type, extension: ext };
}

/**
 * Valida arquivo no SERVIDOR (após upload, via magic bytes)
 * Uso: await validateFileServerSide(buffer, file.type)
 */
export async function validateFileServerSide(
  buffer: Buffer | Uint8Array,
  declaredMimeType: string
): Promise<FileValidationResult> {
  // Verifica se o MIME declarado está na whitelist
  if (!ALLOWED_MIME_TYPES.includes(declaredMimeType as any)) {
    return { valid: false, error: "Tipo MIME não permitido" };
  }

  // Verifica magic bytes
  const magic = MAGIC_BYTES[declaredMimeType];
  if (!magic) {
    return { valid: false, error: "Tipo MIME não suportado para validação" };
  }

  const header = Array.from(buffer.slice(0, 12));
  const matches = magic.some((sig) =>
    sig.every((byte, i) => header[i] === byte)
  );

  if (!matches) {
    // Tentativa de detectar o tipo real pelos magic bytes
    let detectedType = "unknown";
    for (const [mime, sigs] of Object.entries(MAGIC_BYTES)) {
      if (sigs.some((sig) => sig.every((byte, i) => header[i] === byte))) {
        detectedType = mime;
        break;
      }
    }
    return {
      valid: false,
      error: `Arquivo inválido: assinatura não confere. Declarado: ${declaredMimeType}, Detectado: ${detectedType}`,
    };
  }

  return { valid: true, mimeType: declaredMimeType };
}

/**
 * Converte File para Buffer (para validação server-side via API Route)
 */
export async function fileToBuffer(file: File): Promise<Buffer> {
  const arrayBuffer = await file.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

// ============================================================
// VALIDAÇÃO DE INPUTS ESPECÍFICOS
// ============================================================

/**
 * Valida CPF (algoritmo oficial)
 */
export function validateCpf(cpf: string): boolean {
  const cleaned = sanitizeCpf(cpf);
  if (cleaned.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cleaned)) return false; // Todos dígitos iguais

  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(cleaned[i]) * (10 - i);
  let digit1 = (sum * 10) % 11;
  if (digit1 === 10) digit1 = 0;
  if (digit1 !== parseInt(cleaned[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(cleaned[i]) * (11 - i);
  let digit2 = (sum * 10) % 11;
  if (digit2 === 10) digit2 = 0;
  if (digit2 !== parseInt(cleaned[10])) return false;

  return true;
}

/**
 * Valida email (RFC 5322 simplificado)
 */
export function validateEmail(email: string): boolean {
  const cleaned = sanitizeEmail(email);
  // RFC 5322 simplificado - suficiente para maioria dos casos
  const re = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
  return re.test(cleaned);
}

/**
 * Valida telefone brasileiro
 */
export function validatePhone(phone: string): boolean {
  const cleaned = sanitizePhone(phone);
  // Celular: 11 dígitos (com DDD), Fixo: 10 dígitos
  return cleaned.length >= 10 && cleaned.length <= 11;
}

/**
 * Valida CEP
 */
export function validateCep(cep: string): boolean {
  const cleaned = sanitizeCep(cep);
  return cleaned.length === 8;
}

/**
 * Valida data/hora (ISO string ou datetime-local)
 */
export function validateDatetime(datetime: string): boolean {
  if (!datetime) return false;
  const date = new Date(datetime);
  return !isNaN(date.getTime());
}

// ============================================================
// SANITIZAÇÃO DE OBJETOS COMPLETOS (formulários)
// ============================================================

export interface SanitizedServiceForm {
  client_name: string;
  client_phone: string;
  client_email: string | null;
  client_cpf: string | null;
  client_address: {
    cep: string | null;
    street: string | null;
    neighborhood: string | null;
    city_state: string | null;
  } | null;
  equipment_type: string;
  equipment_brand: string;
  equipment_model: string;
  equipment_serial: string | null;
  description: string;
  notes: string | null;
  scheduled_date: string | null;
  total: number; // em centavos
  commission_percentage: number;
}

export interface SanitizedClientForm {
  name: string;
  phone: string;
  email: string | null;
  cpf: string | null;
  address: Record<string, unknown> | null;
  notes: string | null;
}

/**
 * Sanitiza formulário de criação de cliente
 */
export function sanitizeClientForm(input: Record<string, any>): SanitizedClientForm {
  return {
    name: sanitizeText(input.name, 200),
    phone: sanitizePhone(input.phone),
    email: input.email ? sanitizeEmail(input.email) : null,
    cpf: input.cpf ? sanitizeCpf(input.cpf) : null,
    address: input.address ? {
      cep: input.address.cep ? sanitizeCep(input.address.cep) : null,
      street: input.address.street ? sanitizeText(input.address.street, 200) : null,
      neighborhood: input.address.neighborhood ? sanitizeText(input.address.neighborhood, 100) : null,
      city_state: input.address.city_state ? sanitizeText(input.address.city_state, 100) : null,
    } : null,
    notes: input.notes ? sanitizeText(input.notes, 2000) : null,
  };
}

/**
 * Sanitiza formulário de criação de serviço
 */
export function sanitizeServiceForm(input: Record<string, any>): SanitizedServiceForm {
  return {
    client_name: sanitizeText(input.client_name, 200),
    client_phone: sanitizePhone(input.client_phone),
    client_email: input.client_email ? sanitizeEmail(input.client_email) : null,
    client_cpf: input.client_cpf ? sanitizeCpf(input.client_cpf) : null,
    client_address: input.client_address ? {
      cep: input.client_address.cep ? sanitizeCep(input.client_address.cep) : null,
      street: input.client_address.street ? sanitizeText(input.client_address.street, 200) : null,
      neighborhood: input.client_address.neighborhood ? sanitizeText(input.client_address.neighborhood, 100) : null,
      city_state: input.client_address.city_state ? sanitizeText(input.client_address.city_state, 100) : null,
    } : null,
    equipment_type: sanitizeText(input.equipment_type, 100),
    equipment_brand: sanitizeText(input.equipment_brand, 100),
    equipment_model: sanitizeText(input.equipment_model, 100),
    equipment_serial: input.equipment_serial ? sanitizeText(input.equipment_serial, 50) : null,
    description: sanitizeText(input.description, 5000),
    notes: input.notes ? sanitizeText(input.notes, 2000) : null,
    scheduled_date: input.scheduled_date && validateDatetime(input.scheduled_date) ? input.scheduled_date : null,
    total: input.total !== undefined ? sanitizeMoney(String(input.total)) : 0,
    commission_percentage: typeof input.commission_percentage === "number" ? input.commission_percentage : 0,
  };
}

// ============================================================
// RATE LIMITING (in-memory para dev, Redis para prod)
// ============================================================

interface RateLimitStore {
  [key: string]: number[];
}

declare global {
  var __rateLimitStore: RateLimitStore | undefined;
}

export function rateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; remaining: number; resetTime: number } {
  const now = Date.now();
  const store = globalThis.__rateLimitStore ?? (globalThis.__rateLimitStore = {});
  const requests = (store[key] ?? []).filter((t) => now - t < windowMs);

  if (requests.length >= maxRequests) {
    const oldest = requests[0];
    return {
      allowed: false,
      remaining: 0,
      resetTime: oldest + windowMs,
    };
  }

  requests.push(now);
  store[key] = requests;

  return {
    allowed: true,
    remaining: maxRequests - requests.length,
    resetTime: now + windowMs,
  };
}

// ============================================================
// CSP NONCE GENERATOR (para scripts inline seguros)
// ============================================================

export function generateNonce(): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ============================================================
// EXPORTS
// ============================================================

export const security = {
  sanitizeHtml,
  sanitizeText,
  sanitizeCpf,
  sanitizePhone,
  sanitizeCep,
  sanitizeEmail,
  sanitizeMoney,
  validateFileClientSide,
  validateFileServerSide,
  fileToBuffer,
  validateCpf,
  validateEmail,
  validatePhone,
  validateCep,
  validateDatetime,
  sanitizeServiceForm,
  rateLimit,
  generateNonce,
  ALLOWED_MIME_TYPES,
  ALLOWED_EXTENSIONS,
  MAX_FILE_SIZE,
};