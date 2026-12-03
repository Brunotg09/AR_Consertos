/**
 * Consulta de erros não resolvidos no Sentry (API REST) para o Painel.
 * Fail-closed: qualquer falha retorna available=false, nunca lança.
 */

export interface SentryIssue {
  id: string;
  title: string;
  level: string;
  count: number;
  lastSeen: string;
  permalink: string;
}

export interface SentryQueryConfig {
  apiUrl: string;
  org: string;
  project: string;
  token: string;
}

export interface SentryQueryDeps {
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  config?: SentryQueryConfig;
}

export interface SentryQueryResult {
  available: boolean;
  issues: SentryIssue[];
}

export function readSentryQueryConfig(): SentryQueryConfig {
  return {
    apiUrl: process.env.SENTRY_API_URL || "https://sentry.io/api/0",
    org: process.env.SENTRY_ORG ?? "",
    project: process.env.SENTRY_PROJECT ?? "",
    token: process.env.SENTRY_AUTH_TOKEN ?? "",
  };
}

function hasConfig(config: SentryQueryConfig): boolean {
  return Boolean(config.org && config.project && config.token);
}

interface RawSentryIssue {
  id?: unknown;
  title?: unknown;
  level?: unknown;
  count?: unknown;
  lastSeen?: unknown;
  permalink?: unknown;
}

function mapIssue(raw: RawSentryIssue): SentryIssue {
  const count = Number(raw.count);
  const lastSeenRaw = raw.lastSeen;
  let lastSeen = "";
  if (typeof lastSeenRaw === "number" && Number.isFinite(lastSeenRaw)) {
    lastSeen = new Date(lastSeenRaw * 1000).toISOString();
  } else if (typeof lastSeenRaw === "string" && !Number.isNaN(Date.parse(lastSeenRaw))) {
    lastSeen = lastSeenRaw;
  }
  return {
    id: typeof raw.id === "string" ? raw.id : String(raw.id ?? ""),
    title: typeof raw.title === "string" ? raw.title : "Erro sem título",
    level: typeof raw.level === "string" ? raw.level : "error",
    count: Number.isFinite(count) ? count : 0,
    lastSeen,
    permalink: typeof raw.permalink === "string" ? raw.permalink : "",
  };
}

export async function fetchSentryIssues(
  deps: SentryQueryDeps = {}
): Promise<SentryQueryResult> {
  const config = deps.config ?? readSentryQueryConfig();
  if (!hasConfig(config)) return { available: false, issues: [] };

  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const params = new URLSearchParams({
      query: "is:unresolved",
      statsPeriod: "24h",
      limit: "25",
      sort: "date",
    });
    const url = `${config.apiUrl.replace(/\/+$/, "")}/projects/${encodeURIComponent(
      config.org
    )}/${encodeURIComponent(config.project)}/issues/?${params}`;

    const res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) return { available: false, issues: [] };

    const data: unknown = await res.json();
    if (!Array.isArray(data)) return { available: false, issues: [] };

    return { available: true, issues: data.map((item) => mapIssue(item as RawSentryIssue)) };
  } catch {
    return { available: false, issues: [] };
  }
}
