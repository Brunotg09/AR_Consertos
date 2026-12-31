import { HeroCarousel } from "@/components/HeroCarousel";
import { ServiceCard } from "@/components/ServiceCard";
import { productUrl } from "@/lib/slugify";
import { createClient } from "@supabase/supabase-js";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import {
  ArrowRight,
  Cpu,
  ShoppingBag,
  Wrench
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "AR Consertos - Conserto de Eletrodomésticos e Eletrônica",
  description:
    "AR Consertos em Itabaiana/SE. Conserto de eletrodomésticos, linha branca, eletrônica avançada inverter. Garantia de 90 dias. Desde 2017.",
  alternates: {
    canonical: "https://ar-consertos.vercel.app",
  },
};

function createPublicSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function getServices() {
  try {
    const supabase = createPublicSupabase();
    if (!supabase) return [];
    const { data, error } = await supabase
      .from("services")
      .select("*")
      .eq("active", true)
      .order("sort_order", { ascending: true });
    if (error) {
      console.error("[getServices] error:", error.message);
      return [];
    }
    return data || [];
  } catch (err) {
    console.error("[getServices] unexpected error:", err);
    return [];
  }
}

async function getProducts() {
  try {
    const supabase = createPublicSupabase();
    if (!supabase) return [];
    const { data, error } = await supabase
      .from("products")
      .select("*")
      .eq("active", true)
      .order("id", { ascending: false })
      .limit(24);
    if (error) {
      console.error("[getProducts] error:", error.message);
      return [];
    }
    // Embaralha e retorna até 8 produtos aleatórios
    const list = [...(data || [])];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list.slice(0, 8);
  } catch (err) {
    console.error("[getProducts] unexpected error:", err);
    return [];
  }
}

export const revalidate = 3600; // 1h — catálogo estável, reduz carga no Supabase

export default async function Home() {
  const [allServices, products] = await Promise.all([
    getServices(),
    getProducts(),
  ]);

  const daySeed = new Date().getDate();
  const convencionais = allServices
    .filter((s) => s.type === "convencional")
    .sort((a, b) => ((a.id + daySeed) % 3) - ((b.id + daySeed) % 3))
    .slice(0, 12);
  const inverters = allServices.filter((s) => s.type === "inverter");

  return (
    <div className="relative">
      {/* Wrapper exclusivo do Hero */}
  <div className="relative overflow-hidden">
    <div
      className="banner-theme-bg pointer-events-none absolute inset-0 z-0"
      aria-hidden
    />
    <div className="relative z-10">
      <HeroCarousel />
    </div>
  </div>

      {/* Seção O QUE CONSERTAMOS */}
      <section
        className="relative z-10 overflow-hidden "
        style={{ backgroundColor: "var(--site-bg, #141414)" }}
      >
        <div className="section-glow-red" />
        <div
          className="pointer-events-none absolute left-1/2 top-0 h-full w-full -translate-x-1/2 opacity-20 "
          style={{
            background:
              "radial-gradient(ellipse 50% 40% at 0% 28%, var(--section-services-accent, #e7001b) 0%, transparent 70%)",
          }}
        />
        <div className="mx-auto  max-w-full px-4 py-24 sm:px-6 lg:px-20 lg:py-32">
          <div className="max-w-2xl">
            <div className="flex items-center gap-3">
              <div
                className="h-px w-10 rounded"
                style={{ backgroundColor: "var(--section-services-accent, #E30613)" }}
              />
              <span
                className="font-oswald text-[10px] tracking-widest uppercase"
                style={{ color: "var(--section-services-accent, #E30613)" }}
              >
                Serviços
              </span>
            </div>
            <h2 className="mt-4 font-bebas text-5xl tracking-widest text-white sm:text-6xl lg:text-7xl">
              O QUE CONSERTAMOS
            </h2>
            <p
              className="mt-4 max-w-md text-sm leading-relaxed sm:text-base"
              style={{ color: "var(--site-text-muted, #a0a0a0)" }}
            >
              Serviços convencionais com garantia de 90 dias em Itabaiana/SE.
              Desde linha branca até ferramentas e entretenimento.
            </p>
          </div>

          <div className="mt-16 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
            {convencionais.map((service) => (
              <ServiceCard key={service.id} service={service} />
            ))}
          </div>

          <div className="mt-16 text-center">
            <Link
              href="/servicos"
              className="btn-premium-red inline-flex items-center gap-2"
            >
              Ver Todos os Serviços
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Seção REPARO DE ELETRÔNICA INVERTER */}
      <section
        className="relative z-10 overflow-hidden "
        style={{ backgroundColor: "var(--site-bg, #141414)" }}
      >
        <div className="section-glow-purple" />
        <div
          className="pointer-events-none absolute left-1/2 top-0 h-full w-full -translate-x-1/2 opacity-20 "
          style={{
            background:
              "radial-gradient(ellipse 50% 40% at 0% 28%, var(--section-inverter-accent, #8B5CF6) 0%, transparent 70%)",
          }}
        />
        <div className="relative mx-auto  max-w-full px-4 py-24 sm:px-6 lg:px-20 lg:py-32">
          <div className="max-w-2xl">
            <div className="flex items-center gap-3">
              <div
                className="h-px w-10 rounded"
                style={{ backgroundColor: "var(--section-inverter-accent, #8B5CF6)" }}
              />
              <span
                className="font-oswald text-[10px] tracking-widest uppercase"
                style={{ color: "var(--section-inverter-accent, #8B5CF6)" }}
              >
                Tecnologia Avançada
              </span>
            </div>
            <h2 className="mt-4 font-bebas text-5xl tracking-widest text-white sm:text-6xl lg:text-7xl">
              REPARO DE ELETRÔNICA INVERTER
            </h2>
            <p
              className="mt-4 max-w-md text-sm leading-relaxed sm:text-base"
              style={{ color: "var(--site-text-muted, #a0a0a0)" }}
            >
              Laboratório equipado para reparo em nível de componente. Placas de
              ar-condicionado inverter, inversores solares e fontes chaveadas.
            </p>
          </div>

          <div className="mt-10 flex flex-wrap gap-3">
            <div
              className="flex items-center gap-2 rounded-full border px-4 py-2 text-xs"
              style={{
                borderColor: "color-mix(in srgb, var(--section-inverter-accent, #8B5CF6) 20%, transparent)",
                color: "var(--section-inverter-accent, #a78bfa)",
                backgroundColor: "color-mix(in srgb, var(--section-inverter-accent, #8B5CF6) 6%, transparent)",
              }}
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>Diagnóstico em Laboratório</span>
            </div>
            <div
              className="flex items-center gap-2 rounded-full border px-4 py-2 text-xs"
              style={{
                borderColor: "color-mix(in srgb, var(--section-inverter-accent, #8B5CF6) 20%, transparent)",
                color: "var(--section-inverter-accent, #a78bfa)",
                backgroundColor: "color-mix(in srgb, var(--section-inverter-accent, #8B5CF6) 6%, transparent)",
              }}
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>Reparo de Componentes SMD</span>
            </div>
          </div>

          <div className="mt-16 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
            {inverters.map((service) => (
              <ServiceCard
                key={service.id}
                service={service}
                variant="inverter"
              />
            ))}
          </div>

          <div className="mt-16 text-center">
            <Link
              href="/inverter"
              className="btn-premium-purple inline-flex items-center gap-2"
            >
              Ver Todos Inverter
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Produtos disponíveis */}
      <section
        className="relative z-10 border-t border-white/5"
        style={{ backgroundColor: "var(--site-bg, #1a1a1a)" }}
      >
        <div className="mx-auto  max-w-full px-4 py-24 sm:px-6 lg:px-20">
          <div className="flex items-center justify-between">
            <div className="pb-10">
              <div className="flex items-center gap-3">
                <div
                  className="h-px w-10 rounded"
                  style={{ backgroundColor: "var(--brand-primary, #C9A84C)" }}
                />
                <span
                  className="font-oswald text-[10px] tracking-widest uppercase"
                  style={{ color: "var(--brand-primary, #C9A84C)" }}
                >
                  Loja
                </span>
              </div>
              <h2 className="mt-4 font-bebas text-4xl tracking-widest text-white sm:text-5xl">
                PRODUTOS DISPONÍVEIS
              </h2>
            </div>
            <Link
              href="/produtos"
              className="hidden items-center gap-2 rounded-xl border border-white/10 px-5 py-3 text-sm font-medium text-white/70 transition-all hover:bg-white/[0.04] hover:text-white sm:inline-flex"
            >
              Ver Todos
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {products.length > 0 ? (
            <div className="mt-10 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {products.map((p: any) => {
                const image = p.images?.[0] || null;
                return (
                  <Link
                    key={p.id}
                    href={productUrl(p.id, p.name)}
                    className="group relative overflow-hidden rounded-2xl transition-all duration-300 hover:scale-[1.02] hover:-translate-y-1"
                    style={{
                      background: "var(--site-card-bg, rgba(34, 34, 34, 0.45))",
                      backdropFilter: "blur(16px) saturate(140%)",
                      border: "1px solid var(--site-card-border, rgba(255,255,255,0.06))",
                      boxShadow:
                        "0 4px 20px rgba(0,0,0,0.25), inset 0 1px 0 rgba(255,255,255,0.04)",
                    }}
                  >
                    <div className="relative h-[120px] w-full overflow-hidden sm:h-[160px]">
                      {image ? (
                        <img
                          src={image}
                          alt={p.name}
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                          loading="lazy"
                        />
                      ) : (
                        <div
                          className="flex h-full w-full items-center justify-center"
                          style={{ backgroundColor: "rgba(255,255,255,0.03)" }}
                        >
                          <ShoppingBag
                            className="h-8 w-8"
                            style={{ color: "var(--site-text-muted, #444)" }}
                          />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />
                    </div>
                    <div className="p-3 sm:p-4">
                      <span
                        className="text-[10px] uppercase tracking-wider"
                        style={{ color: "var(--brand-primary, #C9A84C)" }}
                      >
                        {p.category || "Loja"}
                      </span>
                      <h3 className="mt-1 line-clamp-2 font-montserrat text-sm font-bold text-white">
                        {p.name}
                      </h3>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                        <span
                          className="font-oswald text-base font-bold sm:text-lg"
                          style={{ color: "var(--brand-accent, #E30613)" }}
                        >
                          R$ {Number(p.price).toFixed(2).replace(".", ",")}
                        </span>
                        <span
                          className="text-[10px]"
                          style={{ color: "var(--site-text-muted, #888888)" }}
                        >
                          {p.stock > 0
                            ? `${p.stock} em estoque`
                            : "Indisponível"}
                        </span>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="mt-10 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <div
                  key={i}
                  className="card-convencional flex flex-col items-center justify-center py-8 text-center sm:py-12"
                >
                  <div
                    className="h-12 w-12 rounded-full sm:h-16 sm:w-16"
                    style={{ backgroundColor: "rgba(201,168,76,0.08)" }}
                  />
                  <p className="mt-4 text-sm" style={{ color: "var(--site-text-muted, #888888)" }}>
                    Produto em breve
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* CTA visível só no mobile (no desktop o link fica no cabeçalho da seção) */}
          <div className="mt-10 text-center sm:hidden">
            <Link
              href="/produtos"
              className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-5 py-3 text-sm font-medium text-white/70 transition-all hover:bg-white/[0.04] hover:text-white"
            >
              Ver Todos os Produtos
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* Stats */}
      <section
        className="relative z-10 border-t border-white/5"
        style={{ backgroundColor: "var(--site-bg, #1a1a1a)" }}
      >
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
            {[
              { value: "9+", label: "Anos de Experiência" },
              { value: "30+", label: "Tipos de Serviço" },
              { value: "90", label: "Dias de Garantia" },
              { value: "100%", label: "Foco em Qualidade" },
            ].map((stat) => (
              <div key={stat.label} className="text-center">
                <div className="font-bebas text-4xl tracking-wider text-white sm:text-5xl">
                  {stat.value}
                </div>
                <div
                  className="mt-1 text-xs tracking-wide uppercase"
                  style={{ color: "var(--site-text-muted, #888888)" }}
                >
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Vercel: métricas de performance (Web Vitals) e analytics da página */}
      <SpeedInsights />
      <Analytics />
    </div>
  );
}
