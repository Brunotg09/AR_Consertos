/**
 * Sanitização de eventos do sistema antes de qualquer persistência ou
 * envio para o Sentry/Grafana. Fail-closed: valor inválido lança erro.
 */

export type SystemEventSeverity = "info" | "warning" | "error" | "critical";
export type SystemEventSource = "api" | "webhook" | "cron" | "payment" | "push" | "ui";

export interface SanitizedSystemEvent {
  source: SystemEventSource;
  severity: SystemEventSeverity;
  message: string;
  route?: string;
  externalId?: string;
  context?: Record<string, unknown>;
  occurredAt: string;
}

const SOURCES: ReadonlySet<string> = new Set(["api", "webhook", "cron", "payment", "push", "ui"]);
const SEVERITIES: ReadonlySet<string> = new Set(["info", "warning", "error", "critical"]);

const SENSITIVE_KEY_RE = /token|authorization|password|secret|api[_-]?key|card|cpf|payload/i;
const MAX_MESSAGE = 500;
const MAX_ROUTE = 300;
const MAX_CONTEXT_KEYS = 20;
const MAX_CONTEXT_BYTES = 10 * 1024;
const REDACTED = "[REDACTED]";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function redact(value: unknown, depth: number): unknown {
  if (depth > 5) return REDACTED;
  if (typeof value === "string") return truncate(value, MAX_MESSAGE);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return value.slice(0, 10).map((item) => redact(item, depth + 1));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY_RE.test(key) ? REDACTED : redact(val, depth + 1);
    }
    return out;
  }
  return REDACTED;
}

function sanitizeContext(context: unknown): Record<string, unknown> | undefined {
  if (context === undefined || context === null) return undefined;
  if (!isRecord(context)) return undefined;

  const entries = Object.entries(context).slice(0, MAX_CONTEXT_KEYS);
  let out: Record<string, unknown> = {};
  for (const [key, val] of entries) {
    out[key] = SENSITIVE_KEY_RE.test(key) ? REDACTED : redact(val, 1);
  }

  // Limite serializado: remove chaves do fim até caber em 10 KB.
  while (JSON.stringify(out).length > MAX_CONTEXT_BYTES && Object.keys(out).length > 1) {
    const keys = Object.keys(out);
    delete out[keys[keys.length - 1]];
  }
  return out;
}

export function sanitizeSystemEvent(input: unknown): SanitizedSystemEvent {
  if (!isRecord(input)) throw new Error("Evento inválido");
  const { source, severity, message, route, externalId, context, occurredAt } = input;

  if (typeof source !== "string" || !SOURCES.has(source)) {
    throw new Error("Origem de evento inválida");
  }
  if (typeof severity !== "string" || !SEVERITIES.has(severity)) {
    throw new Error("Severidade de evento inválida");
  }
  if (typeof message !== "string" || message.trim().length === 0) {
    throw new Error("Mensagem de evento inválida");
  }

  const sanitized: SanitizedSystemEvent = {
    source: source as SystemEventSource,
    severity: severity as SystemEventSeverity,
    message: truncate(message, MAX_MESSAGE),
    occurredAt:
      typeof occurredAt === "string" && !Number.isNaN(Date.parse(occurredAt))
        ? occurredAt
        : new Date().toISOString(),
  };

  if (typeof route === "string" && route.length > 0) {
    sanitized.route = truncate(route, MAX_ROUTE);
  }
  if (typeof externalId === "string" && externalId.length > 0) {
    sanitized.externalId = truncate(externalId, 200);
  }
  const cleanContext = sanitizeContext(context);
  if (cleanContext && Object.keys(cleanContext).length > 0) {
    sanitized.context = cleanContext;
  }
  return sanitized;
}

export interface OperationalEventInput {
  source: SystemEventSource;
  route: string;
  error: unknown;
  severity?: SystemEventSeverity;
  context?: Record<string, unknown>;
}

/**
 * Converte um erro capturado em evento sanitizado. Usa apenas a mensagem —
 * nunca a stack, que pode conter valores de ambiente.
 */
export function createOperationalEvent(input: OperationalEventInput): SanitizedSystemEvent {
  let message = "Erro operacional";
  if (input.error instanceof Error) {
    message = input.error.message || message;
  } else if (typeof input.error === "string") {
    message = input.error || message;
  } else if (isRecord(input.error) && typeof input.error.message === "string") {
    message = input.error.message || message;
  }

  return sanitizeSystemEvent({
    source: input.source,
    severity: input.severity ?? "error",
    message,
    route: input.route,
    context: input.context,
    occurredAt: new Date().toISOString(),
  });
}
