const { withSentryConfig } = require('@sentry/nextjs');

// Host de ingestão do Sentry para o CSP (apenas quando configurado).
const sentryConnectSrc = process.env.SENTRY_DSN
  ? ` https://${new URL(process.env.SENTRY_DSN).host}`
  : '';

const withPWA = require('next-pwa')({
  dest: 'public',
  register: true,
  skipWaiting: true,
  disable: process.env.NODE_ENV === 'development',
  // Limpa caches de versoes antigas do workbox (evita servir JS/CSS corrompidos/antigos)
  cleanupOutdatedCaches: true,
  fallbacks: {
    document: '/offline',
  },
  // Excluir chunks de rotas privadas e vídeos do precache
  exclude: [
    /chunks\/app\/private\//,
    /chunks\/app\/parceiro\//,
    /videos\//,
  ],
  runtimeCaching: [
    {
      // Imagens + fontes self-hosted do next/font (/_next/static/media/*.woff2
      // têm URL com hash por build → CacheFirst é seguro e evita baixar de
      // novo a cada visita, inclusive no PWA).
      urlPattern: /\.(?:png|jpg|jpeg|webp|gif|svg|woff2?|ttf)$/i,
      handler: 'CacheFirst',
      options: {
        // v2: renomeado para invalidar o cache antigo (mojibake em JS/CSS)
        cacheName: 'images-cache-v2',
        expiration: {
          maxEntries: 200,
          maxAgeSeconds: 60 * 60 * 24 * 30,
        },
      },
    },
    {
      urlPattern: /\.(?:js|css)$/i,
      handler: 'StaleWhileRevalidate',
      options: {
        // v2: renomeado para invalidar chunks antigos corrompidos.
        // maxAge curto: JS/CSS mudam a cada deploy.
        cacheName: 'static-cache-v2',
        expiration: {
          maxEntries: 100,
          maxAgeSeconds: 60 * 60 * 24,
        },
      },
    },
    // Supabase CDN: cache de imagens de storage público
    {
      urlPattern: /^https:\/\/.*\.supabase\.co\/storage\/v1\/object\/public\/.*/i,
      handler: 'CacheFirst',
      options: {
        cacheName: 'supabase-images-cache-v2',
        expiration: {
          maxEntries: 100,
          maxAgeSeconds: 60 * 60 * 24 * 7,
        },
      },
    },
  ],
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  // SEGURANÇA E ANTI-ENGENHARIA REVERSA:
  // Desativa source maps no navegador em produção (impede visualização do TypeScript original via DevTools)
  productionBrowserSourceMaps: false,
  // Permite build isolado (sem colidir com o `next dev` rodando em .next)
  distDir: process.env.NEXT_DIST_DIR || '.next',
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'tyzwzjhwoldzxcybhwda.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
      {
        protocol: 'https',
        hostname: '**.supabase.co',
        pathname: '/**',
      },
    ],
  },
  // SEGURANÇA: Não expor variáveis de ambiente no bundle do cliente via env:{}.
  // Use NEXT_PUBLIC_ prefix nas variáveis que precisam ser acessíveis no cliente.
  // Variáveis sem NEXT_PUBLIC_ ficam apenas no servidor.
  experimental: {
    optimizePackageImports: [
      'lucide-react',
      '@radix-ui/react-icons',
    ],
    // Necessário no Next 14 para carregar instrumentation.ts (Sentry).
    instrumentationHook: true,
  },
  webpack: (config) => {
    config.ignoreWarnings = [
      { module: /node_modules\/@supabase/ },
      { message: /Serializing big strings/ },
    ];
    return config;
  },
  async headers() {
    const securityHeaders = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    ];

    if (process.env.NODE_ENV === 'production') {
      securityHeaders.push(
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        { key: 'Content-Security-Policy', value: `default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://sdk.mercadopago.com https://www.googletagmanager.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https://*.supabase.co https://www.google-analytics.com https://*.google-analytics.com; media-src 'self' blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.mercadopago.com https://*.mercadopago.com https://*.google-analytics.com https://www.googletagmanager.com${sentryConnectSrc}; frame-src 'self' https://*.mercadopago.com https://sdk.mercadopago.com; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self' https://*.mercadopago.com; upgrade-insecure-requests;` },
      );
    }

    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
      // Cache de longo prazo para assets de public/ (Lighthouse "Uses efficient
      // cache policy on static assets" / "Arquivos baixados de novo a cada
      // visita"). stale-while-revalidate permite trocar o conteúdo sem quebrar
      // quem já tem a versão antiga em cache.
      // IMPORTANTE: sw.js, push-sw.js e workbox-* ficam FORA de propósito —
      // service workers precisam revalidar para propagar atualizações.
      // /_next/static já é servido imutável pelo próprio Next/Vercel.
      {
        source: '/videos/(.*)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' },
        ],
      },
      {
        source: '/icons/(.*)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' },
        ],
      },
      {
        source: '/logo_ArConsertos.webp',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' },
        ],
      },
      {
        source: '/manifest.json',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
    ];
  },
  async redirects() {
    return [];
  },
};

// Sentry: aplicado apenas quando SENTRY_DSN existe; upload de source maps
// só quando SENTRY_AUTH_TOKEN também existe.
const nextConfigWithSentry = process.env.SENTRY_DSN
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      silent: !process.env.SENTRY_AUTH_TOKEN,
      disableServerWebpackPlugin: !process.env.SENTRY_AUTH_TOKEN,
      disableClientWebpackPlugin: !process.env.SENTRY_AUTH_TOKEN,
      hideSourceMaps: true,
    })
  : nextConfig;

module.exports = process.env.NODE_ENV === "production" ? withPWA(nextConfigWithSentry) : nextConfigWithSentry;
