/**
 * Instrumentação do Next.js (Next 14: exige experimental.instrumentationHook).
 * Inicializa o Sentry no servidor/edge quando SENTRY_DSN está configurado.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
    const { initTelemetry } = await import("./src/lib/observability/telemetry");
    initTelemetry();
  }
  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}
