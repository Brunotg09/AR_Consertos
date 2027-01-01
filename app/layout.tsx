import { ChatProvider } from "@/components/ChatProvider";
import { ConditionalLayout } from "@/components/ConditionalLayout";
import { GoogleAnalytics } from "@/components/GoogleAnalytics";
import { Toaster } from "@/components/ui/sonner";
import { CartProvider } from "@/contexts/CartContext";
import { SeasonalThemeProvider } from "@/contexts/SeasonalThemeContext";
import { TwoFAProvider } from "@/contexts/TwoFAProvider";
import { PwaCleanup } from "@/components/PwaCleanup";
import { AntiInspectGuard } from "@/components/AntiInspectGuard";
import { NotificationPermissionModal } from "@/components/NotificationPermissionModal";
import { OfflineBanner } from "@/hooks/useOffline";
import type { Metadata, Viewport } from "next";
import { ThemeProvider } from "next-themes";
import { localBusinessSchema, organizationSchema } from "@/lib/seo-schemas";
import { Bebas_Neue, Inter, Montserrat, Oswald } from "next/font/google";
import "./globals.css";

const baseUrl = "https://ar-consertos.vercel.app";

/**
 * Fontes self-hosted via next/font/google.
 *
 * Substitui o <link> externo para fonts.googleapis.com, que era um recurso
 * BLOCKING de renderização em todas as páginas (Lighthouse "Reduce initial
 * server response time" / "Eliminate render-blocking requests"). Benefícios:
 * - fontes servidas do próprio domínio (/_next/static/media), sem handshake
 *   externo e com cache imutável;
 * - `display: swap` mantém o texto legível durante o load (sem FOIT);
 * - métricas de fonte embutidas reduzem CLS.
 * As variáveis (--font-*) são aplicadas como class no <html> e consumidas
 * pelo tailwind.config (fontFamily) e pelo globals.css.
 */
const fontBebas = Bebas_Neue({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-bebas",
  display: "swap",
});
const fontInter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});
const fontMontserrat = Montserrat({
  subsets: ["latin"],
  weight: ["400", "700", "900"],
  variable: "--font-montserrat",
  display: "swap",
});
const fontOswald = Oswald({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-oswald",
  display: "swap",
 });

const localBusinessData = {
  name: "AR Consertos - Assistência Técnica & Eletrônica Inverter",
  url: baseUrl,
  description:
    "Conserto de eletrodomésticos, linha branca e eletrônica inverter em Itabaiana/SE. Garantia de 90 dias desde 2017.",
  telephone: "+55-79-99944-6596",
  email: "contato@arconsertos.com.br",
  logo: `${baseUrl}/logo_ArConsertos.webp`,
  image: `${baseUrl}/logo_ArConsertos.webp`,
  address: {
    streetAddress: "Centro - Em breve endereço fixo",
    addressLocality: "Itabaiana",
    addressRegion: "SE",
    postalCode: "49500-000",
    addressCountry: "BR",
  },
  geo: {
    latitude: -10.6842,
    longitude: -37.4216,
  },
  areaServed: [
    { "@type": "City", name: "Itabaiana" },
    { "@type": "City", name: "Aracaju" },
    { "@type": "State", name: "Sergipe" },
    { "@type": "State", name: "Bahia" },
  ],
  priceRange: "$$",
  openingHours: [
    { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
    { dayOfWeek: "Saturday", opens: "08:00", closes: "12:00" },
  ],
  brands: ["Samsung", "LG", "Brastemp", "Electrolux", "Consul", "Gree", "Midea"],
  sameAs: ["https://www.instagram.com/a.rconsertos/"],
  aggregateRating: { ratingValue: 4.8, reviewCount: 127 },
  department: [
    {
      name: "Conserto de Ar Condicionado",
      description: "Manutenção, instalação e conserto de ar condicionado split e inverter",
      url: `${baseUrl}/servicos/ar-condicionado`,
      telephone: "+55-79-99944-6596",
      openingHours: [
        { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
        { dayOfWeek: "Saturday", opens: "08:00", closes: "12:00" },
      ],
    },
    {
      name: "Conserto de Eletrodomésticos Linha Branca",
      description: "Conserto de geladeira, máquina de lavar, microondas, fogão",
      url: `${baseUrl}/servicos/linha-branca`,
      telephone: "+55-79-99944-6596",
      openingHours: [
        { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
        { dayOfWeek: "Saturday", opens: "08:00", closes: "12:00" },
      ],
    },
    {
      name: "Eletrônica Avançada Inverter",
      description: "Reparo de placas inverter, fontes chaveadas, microcontroladores",
      url: `${baseUrl}/servicos/eletronica-inverter`,
      telephone: "+55-79-99944-6596",
      openingHours: [
        { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
      ],
    },
  ],
};

export const viewport: Viewport = {
  themeColor: "#C9A84C",
};

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  applicationName: "AR Consertos",
  title: {
    default: "AR Consertos - Conserto de Eletrodomésticos e Eletrônica",
    template: "%s | AR Consertos",
  },
  description:
    "Assistência técnica em Itabaiana/SE. Conserto de ar condicionado, geladeira, máquina de lavar, microondas e linha branca. Orçamento grátis e garantia de 90 dias. AR Consertos!",
  keywords: [
    "assistência técnica em Itabaiana",
    "conserto de ar condicionado em Itabaiana",
    "conserto de eletrodomésticos em Itabaiana",
    "assistência técnica de eletrodomésticos Sergipe",
    "conserto de ar condicionado Sergipe",
    "conserto de ar condicionado split",
    "manutenção de ar condicionado",
    "instalação de ar condicionado",
    "higienização de ar condicionado",
    "conserto de geladeira",
    "conserto de máquina de lavar",
    "conserto de microondas",
    "conserto de fogão e cooktop",
    "conserto de linha branca",
    "eletrônica inverter",
    "inversor solar",
    "conserto de eletrônica avançada",
    "orçamento grátis",
    "garantia de 90 dias",
    "conserto perto de mim",
    "AR Consertos",
    "Itabaiana",
    "Sergipe",
  ],
  authors: [{ name: "AR Consertos" }],
  creator: "AR Consertos",
  publisher: "AR Consertos",
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/icons/icon-192x192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512x512.png", sizes: "512x512", type: "image/png" },
      { url: "/logo_ArConsertos.webp", sizes: "any", type: "image/webp" },
    ],
    shortcut: "/icons/icon-192x192.png",
    apple: "/icons/icon-512x512.png",
  },
  manifest: "/manifest.json",
  openGraph: {
    title: "AR Consertos - Conserto de Eletrodomésticos e Eletrônica",
    description: "AR Consertos em Itabaiana/SE. Conserto de eletrodomésticos, linha branca, eletrônica avançada inverter.",
    url: baseUrl,
    siteName: "AR Consertos",
    locale: "pt_BR",
    type: "website",
    images: [
      {
        url: `${baseUrl}/logo_ArConsertos.webp`,
        width: 512,
        height: 512,
        alt: "AR Consertos - Conserto de Eletrodomésticos",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "AR Consertos - Conserto de Eletrodomésticos e Eletrônica Inverter",
    description: "Conserto de eletrodomésticos e eletrônica inverter em Itabaiana/SE. Garantia de 90 dias.",
    images: [`${baseUrl}/logo_ArConsertos.webp`],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  alternates: {
    canonical: baseUrl,
  },
  verification: {
    google: "1HEMZIn_wJ8Q0rbpOylZiRbhjQPq59J0hSLz_k6s-8Q",
  },
  other: {
    "google-site-verification": "1HEMZIn_wJ8Q0rbpOylZiRbhjQPq59J0hSLz_k6s-8Q",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const localBusinessData = {
    name: "AR Consertos - Assistência Técnica & Eletrônica Inverter",
    url: baseUrl,
    description:
      "Conserto de eletrodomésticos, linha branca e eletrônica inverter em Itabaiana/SE. Garantia de 90 dias desde 2017.",
    telephone: "+55-79-99944-6596",
    email: "contato@arconsertos.com.br",
    logo: `${baseUrl}/logo_ArConsertos.webp`,
    image: `${baseUrl}/logo_ArConsertos.webp`,
    address: {
      streetAddress: "Centro - Em breve endereço fixo",
      addressLocality: "Itabaiana",
      addressRegion: "SE",
      postalCode: "49500-000",
      addressCountry: "BR",
    },
    geo: {
      latitude: -10.6842,
      longitude: -37.4216,
    },
    areaServed: [
      { "@type": "City", name: "Itabaiana" },
      { "@type": "City", name: "Aracaju" },
      { "@type": "State", name: "Sergipe" },
      { "@type": "State", name: "Bahia" },
    ],
    priceRange: "$$",
    openingHours: [
      { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
      { dayOfWeek: "Saturday", opens: "08:00", closes: "12:00" },
    ],
    brands: ["Samsung", "LG", "Brastemp", "Electrolux", "Consul", "Gree", "Midea"],
    sameAs: ["https://www.instagram.com/a.rconsertos/"],
    aggregateRating: { ratingValue: 4.8, reviewCount: 127 },
    department: [
      {
        name: "Conserto de Ar Condicionado",
        description: "Manutenção, instalação e conserto de ar condicionado split e inverter",
        url: `${baseUrl}/servicos/ar-condicionado`,
        telephone: "+55-79-99944-6596",
        openingHours: [
          { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
          { dayOfWeek: "Saturday", opens: "08:00", closes: "12:00" },
        ],
      },
      {
        name: "Conserto de Eletrodomésticos Linha Branca",
        description: "Conserto de geladeira, máquina de lavar, microondas, fogão",
        url: `${baseUrl}/servicos/linha-branca`,
        telephone: "+55-79-99944-6596",
        openingHours: [
          { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
          { dayOfWeek: "Saturday", opens: "08:00", closes: "12:00" },
        ],
      },
      {
        name: "Eletrônica Avançada Inverter",
        description: "Reparo de placas inverter, fontes chaveadas, microcontroladores",
        url: `${baseUrl}/servicos/eletronica-inverter`,
        telephone: "+55-79-99944-6596",
        openingHours: [
          { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
        ],
      },
    ],
  };

  const localBusinessJsonLd = localBusinessSchema(localBusinessData);
  const organizationJsonLd = organizationSchema({
    name: "AR Consertos",
    url: baseUrl,
    logo: `${baseUrl}/logo_ArConsertos.webp`,
    sameAs: ["https://www.instagram.com/a.rconsertos/"],
    contactPoint: [
      {
        telephone: "+55-79-99944-6596",
        contactType: "customer service",
        availableLanguage: ["Portuguese"],
        areaServed: "BR",
      },
    ],
  });

  return (
    <html
      lang="pt-BR"
      className={`${fontBebas.variable} ${fontInter.variable} ${fontMontserrat.variable} ${fontOswald.variable} overflow-x-hidden`}
      suppressHydrationWarning
    >
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify([localBusinessJsonLd, organizationJsonLd]).replace(/</g, "\\u003c"),
          }}
        />
        <link rel="preconnect" href="https://tyzwzjhwoldzxcybhwda.supabase.co" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://tyzwzjhwoldzxcybhwda.supabase.co" />
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5" />
        <meta name="theme-color" content="#C9A84C" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="AR Consertos" />
      </head>
      <body className="min-h-screen flex flex-col overflow-x-hidden">
        <ThemeProvider attribute="class" defaultTheme="dark">
          <SeasonalThemeProvider>
            <AntiInspectGuard />
            <PwaCleanup />
            <OfflineBanner />
            <CartProvider>
              <TwoFAProvider>
                <ChatProvider>
                  <ConditionalLayout>{children}</ConditionalLayout>
                </ChatProvider>
              </TwoFAProvider>
            </CartProvider>
            <Toaster />
            {/* Pede a permissão de push (senão o navegador fica em permission=default
                e os testes de notificação encontram sent: 0) */}
            <NotificationPermissionModal />
            <GoogleAnalytics />
          </SeasonalThemeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}