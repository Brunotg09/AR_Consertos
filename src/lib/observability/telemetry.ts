/**
 * Telemetria de saída para o Grafana Cloud via OpenTelemetry (OTLP/HTTP).
 *
 * - Inicialização preguiçosa e idempotente (chamada em instrumentation.ts).
 * - Nunca lança: se a configuração estiver incompleta, tudo vira no-op.
 * - SOMENTE servidor.
 */

import { logs as logsApi, SeverityNumber } from "@opentelemetry/api";
import { LoggerProvider, SimpleLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import {
  buildGrafanaAuthHeader,
  buildOtlpUrl,
  readGrafanaConfig,
  shouldEnableGrafana,
} from "./grafana";
import type { SanitizedSystemEvent } from "@/lib/system-events";

const SERVICE_NAME = "ar-conserto";
const METRIC_EXPORT_INTERVAL = 60_000;

let loggerProvider: LoggerProvider | null = null;
let meterProvider: MeterProvider | null = null;
let initAttempted = false;

const SEVERITY_MAP: Record<SanitizedSystemEvent["severity"], SeverityNumber> = {
  info: SeverityNumber.INFO,
  warning: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
  critical: SeverityNumber.FATAL,
};

function createLoggerProvider(): LoggerProvider | null {
  try {
    const config = readGrafanaConfig();
    if (!shouldEnableGrafana(config)) return null;

    const headers = { Authorization: buildGrafanaAuthHeader(config.username, config.password) };
    const resource = resourceFromAttributes({ [ATTR_SERVICE_NAME]: SERVICE_NAME });
    const exporter = new OTLPLogExporter({
      url: buildOtlpUrl(config.endpoint, "v1/logs"),
      headers,
    });
    return new LoggerProvider({
      resource,
      processors: [new SimpleLogRecordProcessor({ exporter })],
    });
  } catch {
    return null;
  }
}

function createMeterProvider(): MeterProvider | null {
  try {
    const config = readGrafanaConfig();
    if (!shouldEnableGrafana(config)) return null;

    const headers = { Authorization: buildGrafanaAuthHeader(config.username, config.password) };
    const resource = resourceFromAttributes({ [ATTR_SERVICE_NAME]: SERVICE_NAME });
    const exporter = new OTLPMetricExporter({
      url: buildOtlpUrl(config.endpoint, "v1/metrics"),
      headers,
    });
    return new MeterProvider({
      resource,
      readers: [
        new PeriodicExportingMetricReader({
          exporter,
          exportIntervalMillis: METRIC_EXPORT_INTERVAL,
        }),
      ],
    });
  } catch {
    return null;
  }
}

/**
 * Inicializa (uma única vez) os providers do Grafana Cloud.
 * Desativado silenciosamente quando as variáveis não estão completas.
 */
export function initTelemetry(): void {
  if (initAttempted) return;
  initAttempted = true;
  loggerProvider = createLoggerProvider();
  meterProvider = createMeterProvider();

  // Registra o provider global para que o SDK emita logs de diagnóstico
  // também quando alguém usar a API global `logs.getLogger()`.
  if (loggerProvider) {
    try {
      logsApi.setGlobalLoggerProvider(loggerProvider);
    } catch {
      // Já registrado — ignorar.
    }
  }
}

function flattenContext(context: Record<string, unknown> | undefined): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  if (!context) return attrs;
  for (const [key, value] of Object.entries(context)) {
    if (value === null || value === undefined) continue;
    attrs[key] =
      typeof value === "object" ? JSON.stringify(value).slice(0, 500) : value;
  }
  return attrs;
}

/** Envia um evento sanitizado como log para o Grafana. Nunca lança. */
export async function sendGrafanaLog(event: SanitizedSystemEvent): Promise<void> {
  try {
    initTelemetry();
    if (!loggerProvider) return;
    const logger = loggerProvider.getLogger(SERVICE_NAME);
    logger.emit({
      body: event.message,
      severityNumber: SEVERITY_MAP[event.severity],
      timestamp: Date.parse(event.occurredAt) || Date.now(),
      attributes: {
        "event.source": event.source,
        "event.severity": event.severity,
        ...(event.route ? { "event.route": event.route } : {}),
        ...(event.externalId ? { "event.external_id": event.externalId } : {}),
        ...flattenContext(event.context),
      },
    });
  } catch {
    // Best-effort: telemetria nunca afeta o fluxo principal.
  }
}

/** Registra uma métrica numérica no Grafana. Nunca lança. */
export async function sendGrafanaMetric(
  name: string,
  value: number,
  attributes?: Record<string, string>
): Promise<void> {
  try {
    initTelemetry();
    if (!meterProvider || !Number.isFinite(value)) return;
    const safeName = name.replace(/[^a-zA-Z0-9_.]/g, "_").slice(0, 200);
    if (!safeName) return;
    meterProvider
      .getMeter(SERVICE_NAME)
      .createCounter(safeName)
      .add(value, attributes);
  } catch {
    // Best-effort.
  }
}
