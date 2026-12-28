"use client";

export const dynamic = "force-dynamic";

import { useFloatingWidget } from "@/components/FloatingWidget";
import { ServiceCard } from "@/components/ServiceCard";
import { useServices } from "@/hooks/useServices";
import { Filter, Loader2, Wrench } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo } from "react";

function ServicosContent() {
  const { trigger } = useFloatingWidget();
  const router = useRouter();
  const searchParams = useSearchParams();
  const categoriaAtiva = searchParams.get("categoria") || "Todas";

  const { services, loading } = useServices({
    activeOnly: true,
    type: "convencional",
  });

  const categorias = useMemo(
    () => Array.from(new Set(services.map((s) => s.category))),
    [services],
  );

  useEffect(() => { trigger("schedule"); }, [trigger]);

  useEffect(() => {
    document.title = "Serviços de Conserto | A.R Consertos - Garantia 90 Dias";

    const metaDesc = "Catálogo completo de serviços de conserto de eletrodomésticos em Itabaiana/SE. Máquinas de lavar, geladeiras, micro-ondas e mais. Garantia de 90 dias.";
    let metaTag = document.querySelector('meta[name="description"]');
    if (!metaTag) {
      metaTag = document.createElement("meta");
      metaTag.setAttribute("name", "description");
      document.head.appendChild(metaTag);
    }
    metaTag.setAttribute("content", metaDesc);

    const canonicalUrl = "https://ar-consertos.vercel.app/servicos";
    let canonicalTag = document.querySelector('link[rel="canonical"]');
    if (!canonicalTag) {
      canonicalTag = document.createElement("link");
      canonicalTag.setAttribute("rel", "canonical");
      document.head.appendChild(canonicalTag);
    }
    canonicalTag.setAttribute("href", canonicalUrl);
  }, []);

  const handleCategoryChange = (cat: string) => {
    if (cat === "Todas") {
      router.push("/servicos");
    } else {
      router.push(`/servicos?categoria=${encodeURIComponent(cat)}`);
    }
  };

  const filtrados =
    categoriaAtiva === "Todas"
      ? services
      : services.filter((s) => s.category === categoriaAtiva);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-white/50" />
      </div>
    );
  }

  return (
    <div className="pb-10">
      <section
        className="border-b border-white/5"
        style={{ backgroundColor: "var(--site-bg, #161616)" }}
      >
        <div className="mx-auto max-w-full px-4 py-16 sm:px-8 lg:px-20 flex flex-col items-center text-center">
          <div className="flex flex-col items-center text-center gap-3">
            <div
              className="flex h-16 w-16 items-center justify-center rounded-full"
              style={{ backgroundColor: "color-mix(in srgb, var(--section-services-accent, #E30613) 12%, transparent)" }}
            >
              <Wrench className="h-8 w-8" style={{ color: "var(--section-services-accent, #E30613)" }} />
            </div>

            <div
              className="h-1 w-8 rounded"
              style={{ backgroundColor: "var(--section-services-accent, #E30613)" }}
            />
            <h1 className="font-bebas text-3xl tracking-wide text-white sm:text-4xl">
              SERVIÇOS GERAIS
            </h1>
          </div>
          <p className="mt-2 text-sm" style={{ color: "var(--site-text-muted, #888888)" }}>
            Catálogo completo de consertos de eletrodomésticos com garantia de
            90 dias
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <div
              className="flex items-center gap-1.5 text-xs"
              style={{ color: "var(--site-text-muted, #888888)" }}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>Filtrar:</span>
            </div>
            <button
              onClick={() => handleCategoryChange("Todas")}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                categoriaAtiva === "Todas"
                  ? "font-semibold"
                  : "border border-white/10 text-white/70 hover:bg-white/5"
              }`}
              style={
                categoriaAtiva === "Todas"
                  ? {
                      backgroundColor: "var(--section-services-accent, #E30613)",
                      color: "var(--site-btn-text, #ffffff)",
                    }
                  : undefined
              }
            >
              Todas
            </button>
            {categorias.map((cat) => (
              <button
                key={cat}
                onClick={() => handleCategoryChange(cat)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  categoriaAtiva === cat
                    ? "font-semibold"
                    : "border border-white/10 text-white/70 hover:bg-white/5"
                }`}
                style={
                  categoriaAtiva === cat
                    ? {
                        backgroundColor: "var(--section-services-accent, #E30613)",
                        color: "var(--site-btn-text, #ffffff)",
                      }
                    : undefined
                }
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      </section>
      <div className="mx-auto max-w-full px-4 py-12 sm:px-8 lg:px-20">
        <div className="mt-8 grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {filtrados.map((service) => (
            <ServiceCard key={service.id} service={service} />
          ))}
        </div>

        {filtrados.length === 0 && (
          <div className="mt-12 text-center text-sm" style={{ color: "var(--site-text-muted, #888888)" }}>
            Nenhum serviço encontrado nesta categoria.
          </div>
        )}
      </div>
    </div>
  );
}

export default function ServicosPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-white/50" />
      </div>
    }>
      <ServicosContent />
    </Suspense>
  );
}















