/**
 * Configuração do Grafana Cloud (plano gratuito) — helpers puros, sem
 * dependências do SDK OpenTelemetry (carregado só em telemetry.ts).
 *
 * SOMENTE servidor: usa Buffer para o header Basic.
 */

export interface GrafanaConfig {
  endpoint: string;
  username: string;
  password: string;
}

export function shouldEnableGrafana(config: GrafanaConfig): boolean {
  return Boolean(config.endpoint && config.username && config.password);
}

export function buildGrafanaAuthHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

/**
 * O exporter OTLP usa a `url` informada literalmente (não anexa o caminho
 * do sinal), então montamos `${endpoint}/v1/logs` e `${endpoint}/v1/metrics`
 * — formato esperado pelo endpoint OTLP do Grafana Cloud.
 */
export function buildOtlpUrl(endpoint: string, signalPath: "v1/logs" | "v1/metrics"): string {
  const clean = endpoint.replace(/\/+$/, "");
  return clean.endsWith(`/${signalPath}`) ? clean : `${clean}/${signalPath}`;
}

export function readGrafanaConfig(): GrafanaConfig {
  return {
    endpoint: process.env.GRAFANA_CLOUD_OTLP_ENDPOINT ?? "",
    username: process.env.GRAFANA_CLOUD_OTLP_USERNAME ?? "",
    password: process.env.GRAFANA_CLOUD_OTLP_PASSWORD ?? "",
  };
}
