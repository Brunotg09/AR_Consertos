"use client";

export const dynamic = "force-dynamic";

import { ServiceCard } from "@/components/ServiceCard";
import { useServices } from "@/hooks/useServices";
import { Cpu, Loader2, Microscope, Zap } from "lucide-react";
import { useEffect } from "react";

export default function InverterPage() {
  const { services, loading } = useServices({
    activeOnly: true,
    type: "inverter",
  });

  // Dynamic SEO metadata
  useEffect(() => {
    document.title = "Eletrônica Inverter | A.R Consertos - Reparo Avançado";
    
    const metaDesc = "Reparo avançado em eletrônica inverter: ar-condicionado, inversores solares, fontes chaveadas. Laboratório equipado em Itabaiana/SE. Garantia 90 dias.";
    let metaTag = document.querySelector('meta[name="description"]');
    if (!metaTag) {
      metaTag = document.createElement("meta");
      metaTag.setAttribute("name", "description");
      document.head.appendChild(metaTag);
    }
    metaTag.setAttribute("content", metaDesc);

    const canonicalUrl = "https://ar-consertos.vercel.app/inverter";
    let canonicalTag = document.querySelector('link[rel="canonical"]');
    if (!canonicalTag) {
      canonicalTag = document.createElement("link");
      canonicalTag.setAttribute("rel", "canonical");
      document.head.appendChild(canonicalTag);
    }
    canonicalTag.setAttribute("href", canonicalUrl);
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="h-8 w-8 animate-spin text-white/50" />
      </div>
    );
  }

  return (
    <div className="pb-10">
      {/* Hero inverter */}
      <section
        className="border-b border-white/5"
        style={{ backgroundColor: "var(--site-bg, #161616)" }}
      >
        <div className="mx-auto  max-w-full px-4 py-16 sm:px-8 lg:px-20">
          <div className="flex flex-col items-center text-center gap-3">
            <div
              className="flex h-16 w-16 items-center justify-center rounded-full"
              style={{ backgroundColor: "color-mix(in srgb, var(--section-inverter-accent, #8B5CF6) 12%, transparent)" }}
            >
              <Cpu className="h-8 w-8" style={{ color: "var(--section-inverter-accent, #8B5CF6)" }} />
            </div>
            <div
              className="h-1 w-8 rounded"
              style={{ backgroundColor: "var(--section-inverter-accent, #8B5CF6)" }}
            />
            <h1 className="mt-4 font-bebas text-3xl tracking-wide text-white sm:text-5xl">
              ELETRÔNICA AVANÇADA INVERTER
            </h1>
            <p
              className="mt-3 max-w-2xl text-sm leading-relaxed"
              style={{ color: "var(--site-text-muted, #888888)" }}
            >
              Reparo em nível de componente de placas controladoras de
              ar-condicionado inverter, inversores solares e fontes chaveadas.
              Laboratório equipado com osciloscópio, estação de solda e fonte de
              bancada.
            </p>

            <div className="mt-6 flex flex-wrap justify-center gap-4">
              <div
                className="flex items-center gap-2 rounded-full border border-white/10 px-4 py-2 text-xs"
                style={{ color: "var(--section-inverter-accent, #8B5CF6)" }}
              >
                <Zap className="h-4 w-4" />
                <span>Alta Precisão</span>
              </div>
              <div
                className="flex items-center gap-2 rounded-full border border-white/10 px-4 py-2 text-xs"
                style={{ color: "var(--section-inverter-accent, #8B5CF6)" }}
              >
                <Microscope className="h-4 w-4" />
                <span>Diagnóstico Avançado</span>
              </div>
              <div
                className="flex items-center gap-2 rounded-full border border-white/10 px-4 py-2 text-xs"
                style={{ color: "var(--section-inverter-accent, #8B5CF6)" }}
              >
                <Cpu className="h-4 w-4" />
                <span>Reparo de Componentes</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Grid */}
      <div className="mx-auto  max-w-full px-4 py-12 sm:px-8 lg:px-20">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((service) => (
            <ServiceCard
              key={service.id}
              service={service}
              variant="inverter"
            />
          ))}
        </div>
      </div>
    </div>
  );
}



























