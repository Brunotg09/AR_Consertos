/**
 * Consulta de logs recentes no Loki (Grafana Cloud) para o Painel.
 * Fail-closed: qualquer falha retorna available=false, nunca lança.
 */

import { buildGrafanaAuthHeader, type GrafanaConfig } from "./grafana";

export interface GrafanaLog {
  time: string;
  level: string;
  message: string;
  source: string;
}

export type GrafanaQueryConfig = GrafanaConfig & { url: string };

export interface GrafanaQueryDeps {
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  config?: GrafanaQueryConfig;
}

export interface GrafanaQueryResult {
  available: boolean;
  logs: GrafanaLog[];
}

const MAX_LOGS = 50;
const RANGE_MS = 24 * 60 * 60 * 1000;

export function readGrafanaQueryConfig(): GrafanaQueryConfig {
  return {
    url: process.env.GRAFANA_CLOUD_URL ?? "",
    endpoint: process.env.GRAFANA_CLOUD_OTLP_ENDPOINT ?? "",
    username: process.env.GRAFANA_CLOUD_OTLP_USERNAME ?? "",
    password: process.env.GRAFANA_CLOUD_OTLP_PASSWORD ?? "",
  };
}

function hasConfig(config: GrafanaQueryConfig): boolean {
  return Boolean(config.url && config.username && config.password);
}

interface LokiLine {
  level?: unknown;
  message?: unknown;
  source?: unknown;
}

function mapLog(
  nanos: string,
  line: string,
  labels: Record<string, string>
): GrafanaLog | null {
  const nanosNum = Number(nanos);
  if (!Number.isFinite(nanosNum)) return null;

  let level = "info";
  let message = line;
  let source = labels.service_name ?? labels.service ?? "loki";

  try {
    const parsed: unknown = JSON.parse(line);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as LokiLine;
      if (typeof obj.level === "string") level = obj.level;
      if (typeof obj.message === "string") message = obj.message;
      if (typeof obj.source === "string") source = obj.source;
    }
  } catch {
    // Linha não-JSON: usa o texto bruto como mensagem.
  }

  return {
    time: new Date(nanosNum / 1e6).toISOString(),
    level,
    message: message.length > 500 ? message.slice(0, 500) : message,
    source,
  };
}

export async function fetchGrafanaLogs(
  deps: GrafanaQueryDeps = {}
): Promise<GrafanaQueryResult> {
  const config = deps.config ?? readGrafanaQueryConfig();
  if (!hasConfig(config)) return { available: false, logs: [] };

  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const end = Date.now();
    const start = end - RANGE_MS;
    // Label `service_name` vem do recurso OTLP service.name (pontos -> underscores).
    const query = process.env.GRAFANA_CLOUD_LOGS_QUERY || '{service_name="ar-conserto"}';
    const params = new URLSearchParams({
      query,
      limit: String(MAX_LOGS),
      start: String(start * 1e6),
      end: String(end * 1e6),
      direction: "backward",
    });

    const res = await fetchImpl(
      `${config.url.replace(/\/+$/, "")}/loki/api/v1/query_range?${params}`,
      {
        headers: {
          Authorization: buildGrafanaAuthHeader(config.username, config.password),
          Accept: "application/json",
        },
      }
    );
    if (!res.ok) return { available: false, logs: [] };

    const payload = (await res.json()) as {
      data?: {
        result?: Array<{
          stream?: Record<string, string>;
          values?: Array<[string, string]>;
        }>;
      };
    };
    const streams = payload?.data?.result;
    if (!Array.isArray(streams)) return { available: false, logs: [] };

    const logs: GrafanaLog[] = [];
    for (const stream of streams) {
      const labels = stream.stream ?? {};
      for (const value of stream.values ?? []) {
        if (logs.length >= MAX_LOGS) break;
        const [nanos, line] = value;
        const mapped = mapLog(nanos, line, labels);
        if (mapped) logs.push(mapped);
      }
      if (logs.length >= MAX_LOGS) break;
    }
    logs.sort((a, b) => (a.time < b.time ? 1 : -1));

    return { available: true, logs };
  } catch {
    return { available: false, logs: [] };
  }
}
