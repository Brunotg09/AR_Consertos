"use client";

import { ServicePricingConfig, useCart } from "@/contexts/CartContext";
import { useSeasonalTheme } from "@/contexts/SeasonalThemeContext";
import { serviceUrl } from "@/lib/slugify";
import { ArrowUpRight, Building2, CalendarCheck, ChevronLeft, ChevronRight, Image as ImageIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { ServiceIcon } from "./ServiceIcon";

interface ServiceCardProps {
  service: {
    id: number;
    service_id: string;
    name: string;
    description: string;
    category: string;
    type: "convencional" | "inverter";
    price: number | null;
    discount_percentage: number;
    badge_garantia: string;
    icon_name: string;
    images: string[];
    active: boolean;
    partner_id?: string | null;
    partner_name?: string | null;
    pricing_config?: ServicePricingConfig | null;
  };
  variant?: "convencional" | "inverter";
  partner?: boolean;
  isPriority?: boolean;
}

/* Converte #RRGGBB -> "r,g,b" para usar em rgba() */
function hexToRgb(hex: string) {
  const h = hex.replace("#", "");
  const bigint = parseInt(h, 16);
  return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255].join(", ");
}

export function ServiceCard({ service, variant, partner, isPriority }: ServiceCardProps) {
  const type = variant || service.type;
  const isInverter = type === "inverter";
  const isPartner = partner || !!service.partner_id;
  const { settings, activeTheme } = useSeasonalTheme();
  const brandPrimary = settings?.primary_color || "#C9A84C";
  /* Cor da seção (serviços x inverter) — controlada pelo admin */
  const accent = isPartner
    ? "#10B981"
    : isInverter
    ? "var(--section-inverter-accent, #8B5CF6)"
    : "var(--section-services-accent, #E30613)";
  const accentMix = (alpha: number) =>
    `color-mix(in srgb, ${accent} ${alpha}%, transparent)`;

  // Optimize Supabase image URLs with transformation parameters
  const optimizeImageUrl = (url: string, width = 400, height = 300) => {
    if (!url || url.startsWith("data:")) return url;
    // Supabase image transformation API
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}width=${width}&height=${height}&resize=cover&format=webp&quality=75`;
  };

  const images = service.images && service.images.length > 0
    ? service.images.map(url => optimizeImageUrl(url, 400, 300))
    : [];

  const [currentImage, setCurrentImage] = useState(0);
  const [selectedInterval, setSelectedInterval] = useState<string | null>(null);
  const { addService } = useCart();
  const [imageLoaded, setImageLoaded] = useState(false);

  const hasPricing = !!service.pricing_config?.intervals?.length;
  const hasAvulso = service.pricing_config?.model === "avulso" || service.pricing_config?.model === "ambos";
  const hasAssinatura = service.pricing_config?.model === "assinatura" || service.pricing_config?.model === "ambos";

  const nextImage = () => {
    if (images.length === 0) return;
    setCurrentImage((p) => (p + 1) % images.length);
  };
  const prevImage = () => {
    if (images.length === 0) return;
    setCurrentImage((p) => (p - 1 + images.length) % images.length);
  };

  const serviceSlug = service.service_id || `svc-${service.id}`;
  const seoUrl = serviceUrl(service.category, service.name, service.description, service.service_id);

  // Simple 1x1 transparent pixel as blur placeholder
  const blurDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  const handleSchedule = (e: React.MouseEvent) => {
    e.stopPropagation();
    const added = addService({
      id: serviceSlug,
      name: service.name,
      description: service.description,
      category: service.category,
      type: service.type,
      badgeGarantia: service.badge_garantia,
      imagesFolder: "",
      totalImages: service.images?.length || 0,
      iconName: service.icon_name,
      discountPercentage: service.discount_percentage,
      partnerId: service.partner_id || null,
      price: service.price || null,
      pricingConfig: service.pricing_config || null,
      selectedInterval: selectedInterval,
    });
    if (added) {
      toast.success(`${service.name} adicionado ao orçamento!`);
    } else {
      toast.info(`${service.name} já está no orçamento.`);
    }
  };

  return (
    <div
      className="group relative rounded-2xl p-[1px] transition-all duration-300"
      style={{
        background: isPartner
          ? "linear-gradient(135deg, rgba(16,185,129,0.35), rgba(16,185,129,0.05), transparent)"
          : `linear-gradient(135deg, ${accentMix(35)}, ${accentMix(5)}, transparent)`,
      }}
      onMouseEnter={(e) => {
        const el = e.currentTarget;
        el.style.transform = "scale(1.02) translateY(-4px)";
        el.style.background = isPartner
          ? "linear-gradient(135deg, rgba(16,185,129,0.55), rgba(16,185,129,0.15), transparent)"
          : `linear-gradient(135deg, ${accentMix(55)}, ${accentMix(15)}, transparent)`;
        el.style.boxShadow = isPartner
          ? "0 12px 40px rgba(0,0,0,0.35), 0 0 50px rgba(16,185,129,0.18)"
          : `0 12px 40px rgba(0,0,0,0.35), 0 0 50px ${accentMix(18)}`;
      }}
      onMouseLeave={(e) => {
        const el = e.currentTarget;
        el.style.transform = "scale(1) translateY(0)";
        el.style.background = isPartner
          ? "linear-gradient(135deg, rgba(16,185,129,0.35), rgba(16,185,129,0.05), transparent)"
          : `linear-gradient(135deg, ${accentMix(35)}, ${accentMix(5)}, transparent)`;
        el.style.boxShadow = "none";
      }}
    >
      <div
        className="relative h-full overflow-hidden rounded-2xl service-card transition-colors duration-300"
        style={{
          background: "var(--site-card-bg, rgba(34, 34, 34, 0.9))",
          backdropFilter: "blur(16px) saturate(140%)",
          WebkitBackdropFilter: "blur(16px) saturate(140%)",
        }}
      >
      {/* Image carousel - Image inside Link, navigation OUTSIDE */}
      <div className="relative h-[140px] w-full overflow-hidden sm:h-[180px]">
        <Link href={seoUrl} className="block h-full w-full">
          {images.length > 0 ? (
            <>
              <div className="absolute inset-0 overflow-hidden">
                <Image
                  key={currentImage}
                  src={images[currentImage]}
                  alt={`${service.name} ${currentImage + 1}`}
                  fill
                  sizes="(max-width: 1024px) 50vw, 33vw"
                  className={`object-cover transition-opacity duration-700 ${
                    imageLoaded ? "opacity-100" : "opacity-0"
                  }`}
                  placeholder="blur"
                  blurDataURL={blurDataUrl}
                  loading={isPriority ? "eager" : "lazy"}
                  onLoad={() => setImageLoaded(true)}
                  priority={isPriority}
                />
                {!imageLoaded && (
                  <div className="absolute inset-0 flex items-center justify-center" style={{ backgroundColor: "rgba(255,255,255,0.03)" }}>
                    <ImageIcon className="h-12 w-12 animate-pulse" style={{ color: "var(--site-text-muted, #444)" }} />
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex h-full w-full items-center justify-center" style={{ backgroundColor: "rgba(255,255,255,0.03)" }}>
              <ImageIcon className="h-12 w-12" style={{ color: "#444" }} />
            </div>
          )}
        </Link>

        {/* Navigation buttons OUTSIDE the Link */}
        {images.length > 1 && (
          <>
            <button
              onClick={(e) => { e.stopPropagation(); prevImage(); }}
              className="absolute left-2 top-1/2 z-20 -translate-y-1/2 rounded-full p-1.5 opacity-70 transition-all duration-200 sm:opacity-0 sm:group-hover:opacity-100 hover:scale-110"
              style={{ backgroundColor: "rgba(0,0,0,0.5)", backdropFilter: "blur(4px)", color: "white" }}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); nextImage(); }}
              className="absolute right-2 top-1/2 z-20 -translate-y-1/2 rounded-full p-1.5 opacity-70 transition-all duration-200 sm:opacity-0 sm:group-hover:opacity-100 hover:scale-110"
              style={{ backgroundColor: "rgba(0,0,0,0.5)", backdropFilter: "blur(4px)", color: "white" }}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </>
        )}
        {images.length > 1 && (
          <div className="absolute bottom-2 right-2 flex gap-1 sm:bottom-3 sm:right-3">
            {images.map((_, idx) => (
              <button
                key={idx}
                onClick={(e) => { e.stopPropagation(); setCurrentImage(idx); }}
                className="h-1.5 rounded-full transition-all duration-300"
                style={{
                  width: idx === currentImage ? "1.25rem" : "0.375rem",
                  backgroundColor: idx === currentImage ? accent : "var(--site-card-border, rgba(34, 34, 34, 0.9))",
                }}
              />
            ))}
          </div>
        )}

          <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" />

          <div
            className="absolute bottom-2 left-2 flex h-8 w-8 items-center justify-center rounded-xl transition-transform duration-300 group-hover:scale-110 sm:bottom-3 sm:left-3 sm:h-10 sm:w-10"
            style={{
              backgroundColor: "rgba(0,0,0,0.5)",
              backdropFilter: "blur(8px)",
              border: `1px solid ${accentMix(30)}`,
            }}
          >
            <ServiceIcon
              iconName={service.icon_name}
              className="h-4 w-4 sm:h-5 sm:w-5"
              style={{ color: `var(--site-icon-color, ${accent})` }}
            />
          </div>
        </div>

      {/* Content */}
      <div className="p-3 sm:p-5">
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <Link href={seoUrl}>
            <span
              className="rounded-md px-2 py-0.5 sm:px-2.5 sm:py-1 font-oswald text-[10px] tracking-widest uppercase text-white"
              style={{ backgroundColor: accentMix(25), color: accent, border: `1px solid ${accentMix(35)}` }}
            >
              {service.badge_garantia}
            </span>
          </Link>
          {settings?.discount_badge_text && (
            <span
              className="rounded-md px-2 py-0.5 sm:px-2.5 sm:py-1 font-oswald text-[10px] tracking-widest uppercase font-bold animate-pulse"
              style={{
                backgroundColor:
                  activeTheme === "black_friday"
                    ? "rgba(147, 51, 234, 0.25)"
                    : activeTheme === "christmas"
                    ? "rgba(153, 27, 27, 0.25)"
                    : activeTheme === "custom"
                    ? `rgba(${hexToRgb(brandPrimary)}, 0.25)`
                    : "rgba(201, 168, 76, 0.2)",
                color:
                  activeTheme === "black_friday"
                    ? "#c084fc"
                    : activeTheme === "christmas"
                    ? "#fca5a5"
                    : activeTheme === "custom"
                    ? brandPrimary
                    : "#F0E68C",
                border: `1px solid ${
                  activeTheme === "black_friday"
                    ? "#9333ea"
                    : activeTheme === "christmas"
                    ? "#991b1b"
                    : activeTheme === "custom"
                    ? brandPrimary
                    : "#C9A84C"
                }`,
              }}
            >
              {settings.discount_badge_text}
            </span>
          )}
          {service.discount_percentage > 0 && (
            <Link href={seoUrl}>
              <span
                className="rounded-md px-2 py-0.5 sm:px-2.5 sm:py-1 font-oswald text-[10px] tracking-widest uppercase"
                style={{
                  backgroundColor: `rgba(${hexToRgb(brandPrimary)}, 0.15)`,
                  color: brandPrimary,
                  border: `1px solid rgba(${hexToRgb(brandPrimary)}, 0.25)`,
                }}
              >
                Até {service.discount_percentage}% OFF
              </span>
            </Link>
          )}
          {service.partner_id && (
            <Link href={seoUrl}>
              <span
                className="flex items-center gap-1 rounded-md px-2 py-0.5 sm:px-2.5 sm:py-1 font-oswald text-[10px] tracking-widest uppercase"
                style={{ backgroundColor: "rgba(16, 185, 129, 0.15)", color: "#10B981", border: "1px solid rgba(16, 185, 129, 0.25)" }}
              >
                <Building2 className="h-3 w-3" />
                {service.partner_name || "Parceiro"}
              </span>
            </Link>
          )}
        </div>

        <Link href={seoUrl} className="block mt-3 sm:mt-4">
          <h3 className="line-clamp-2 font-montserrat text-sm font-bold uppercase tracking-wide text-white">
            {service.name}
          </h3>
        </Link>

        <Link href={seoUrl} className="block mt-2">
          <p className="text-xs leading-relaxed line-clamp-2" style={{ color: "var(--site-text-muted, #a0a0a0)" }}>
            {service.description}
          </p>
        </Link>

        {/* Price */}
        {service.partner_id && service.price != null && service.price > 0 && (
          <div className="mt-3 flex items-baseline gap-2">
            <span className="font-oswald text-base font-bold sm:text-lg" style={{ color: accent }}>
              R$ {Number(service.price).toFixed(2).replace(".", ",")}
            </span>
          </div>
        )}

        <div className="mt-3 flex items-center gap-2 sm:mt-5 sm:gap-3">
          <Link
            href={seoUrl}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-bold transition-all duration-300 hover:-translate-y-0.5 hover:scale-[1.02] sm:gap-2"
            style={{
              background: `linear-gradient(135deg, ${accent} 0%, color-mix(in srgb, ${accent} 82%, black) 100%)`,
              color: "var(--site-btn-text, #ffffff)",
              boxShadow: `0 4px 14px ${accentMix(35)}, 0 1px 2px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.12)`,
            }}
          >
            <span className="sm:hidden">Detalhes</span>
            <span className="hidden sm:inline">Ver Detalhes</span>
            <ArrowUpRight className="hidden h-3 w-3 opacity-70 sm:block" />
          </Link>
          <button
            onClick={handleSchedule}
            className="flex h-9 w-9 items-center justify-center rounded-xl border transition-all duration-300 hover:scale-105 sm:h-10 sm:w-10"
            style={{ borderColor: accentMix(25), backgroundColor: accentMix(8), color: accent }}
          >
            <CalendarCheck className="h-4 w-4" />
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}
