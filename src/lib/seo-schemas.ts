/**
 * JSON-LD Schema Generators para Google Shopping/Vitrine e Busca Local
 * Uso: import { productSchema, serviceSchema, localBusinessSchema } from '@/lib/seo-schemas'
 */

import type { Metadata } from 'next';

// ============================================================
// TIPOS BASE
// ============================================================

export interface PriceSpecification {
  '@type': 'UnitPriceSpecification';
  priceCurrency: string;
  price: number;
  validFrom?: string;
  validThrough?: string;
  maxPrice?: number;
  minPrice?: number;
  valueAddedTaxIncluded?: boolean;
}

export interface Offer {
  '@type': 'Offer';
  '@id'?: string;
  name?: string;
  description?: string;
  url?: string;
  priceCurrency: string;
  price: number;
  availability: string;
  availabilityStarts?: string;
  availabilityEnds?: string;
  eligibleRegion?: string | { '@type': 'Country'; name: string } | Array<string | { '@type': 'Country'; name: string } | { '@type': 'AdministrativeArea'; name: string }>;
  seller?: { '@type': 'Organization' | 'LocalBusiness'; name: string; '@id': string; telephone?: string; address?: any; geo?: any; aggregateRating?: any };
  priceSpecification?: PriceSpecification;
  itemCondition?: string;
  sku?: string;
  gtin?: string;
  mpn?: string;
  warranty?: string | { '@type': 'WarrantyPromise'; durationOfWarranty: string };
}

export interface AggregateRating {
  '@type': 'AggregateRating';
  ratingValue: number;
  reviewCount: number;
  bestRating?: number;
  worstRating?: number;
}

export interface Review {
  '@type': 'Review';
  author: { '@type': 'Person'; name: string };
  datePublished: string;
  reviewRating: { '@type': 'Rating'; ratingValue: number; bestRating: number };
  reviewBody: string;
}

// ============================================================
// PRODUCT SCHEMA (Google Shopping / Vitrine)
// ============================================================

export interface ProductData {
  id: string | number;
  name: string;
  description: string;
  category: string;
  brand?: string;
  sku?: string;
  gtin?: string;
  mpn?: string;
  price: number;
  originalPrice?: number;
  discountPercentage?: number;
  currency?: string;
  availability: 'in_stock' | 'out_of_stock' | 'preorder' | 'limited';
  stock?: number;
  condition?: 'new' | 'used' | 'refurbished';
  images?: string[];
  rating?: number;
  reviewCount?: number;
  reviews?: Review[];
  url: string;
  sellerName?: string;
  sellerUrl?: string;
  sellerId?: string;
  warranty?: string;
  tags?: string[];
}

export function productSchema(data: ProductData) {
  const currency = data.currency || 'BRL';
  const availabilityMap: Record<string, string> = {
    in_stock: 'https://schema.org/InStock',
    out_of_stock: 'https://schema.org/OutOfStock',
    preorder: 'https://schema.org/PreOrder',
    limited: 'https://schema.org/LimitedAvailability',
  };

  const conditionMap: Record<string, string> = {
    new: 'https://schema.org/NewCondition',
    used: 'https://schema.org/UsedCondition',
    refurbished: 'https://schema.org/RefurbishedCondition',
  };

  const basePrice = data.originalPrice || data.price;
  const salePrice = data.price;
  const hasDiscount = data.discountPercentage && data.discountPercentage > 0;

  const offers: Offer[] = [
    {
      '@type': 'Offer',
      '@id': `${data.url}#offer`,
      name: data.name,
      url: data.url,
      priceCurrency: currency,
      price: salePrice,
      availability: availabilityMap[data.availability] || 'https://schema.org/InStock',
      availabilityStarts: data.availability === 'preorder' ? new Date().toISOString() : undefined,
      eligibleRegion: { '@type': 'Country', name: 'BR' },
      seller: data.sellerName
        ? {
            '@type': 'Organization',
            name: data.sellerName,
            '@id': data.sellerUrl || data.url,
          }
        : undefined,
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        priceCurrency: currency,
        price: salePrice,
        maxPrice: hasDiscount ? basePrice : undefined,
        valueAddedTaxIncluded: true,
      },
      itemCondition: conditionMap[data.condition || 'new'] || 'https://schema.org/NewCondition',
      sku: data.sku || String(data.id),
      gtin: data.gtin,
      mpn: data.mpn,
      warranty: data.warranty
        ? {
            '@type': 'WarrantyPromise',
            durationOfWarranty: data.warranty,
          }
        : undefined,
    },
  ];

  // Se tem desconto, adiciona preço original como segundo offer
  if (hasDiscount && data.originalPrice) {
    offers.unshift({
      '@type': 'Offer',
      '@id': `${data.url}#original-offer`,
      name: `${data.name} (Preço original)`,
      url: data.url,
      priceCurrency: currency,
      price: data.originalPrice,
      availability: 'https://schema.org/InStock',
      eligibleRegion: { '@type': 'Country', name: 'BR' },
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        priceCurrency: currency,
        price: data.originalPrice,
        valueAddedTaxIncluded: true,
      },
    });
  }

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${data.url}#product`,
    name: data.name,
    description: data.description,
    category: data.category,
    brand: data.brand
      ? {
          '@type': 'Brand',
          name: data.brand,
        }
      : undefined,
  sku: data.sku || String(data.id),
  gtin: data.gtin,
  mpn: data.mpn,
  image: data.images?.[0] || undefined,
  images: data.images?.slice(1) || undefined,
  offers,
  aggregateRating: data.rating && data.reviewCount
    ? {
        '@type': 'AggregateRating',
        ratingValue: data.rating,
        reviewCount: data.reviewCount,
        bestRating: 5,
        worstRating: 1,
      }
    : undefined,
  review: data.reviews?.slice(0, 3) || undefined,
  releaseDate: undefined,
  manufacturer: data.brand
    ? {
        '@type': 'Organization',
        name: data.brand,
      }
    : undefined,
  additionalProperty: data.tags?.map((tag) => ({
    '@type': 'PropertyValue',
    name: 'Tag',
    value: tag,
  })),
};
return schema;
}

// ============================================================
// SERVICE SCHEMA (Serviços técnicos)
// ============================================================

export interface ServiceData {
  id: string | number;
  name: string;
  description: string;
  category: string;
  type?: 'convencional' | 'inverter' | 'ambos';
  price: number;
  originalPrice?: number;
  discountPercentage?: number;
  currency?: string;
  availability: 'available' | 'limited' | 'unavailable';
  duration?: string; // ex: "2 horas"
  areaServed?: string[];
  providerName: string;
  providerUrl: string;
  providerId?: string;
  providerPhone?: string;
  providerAddress?: {
    street?: string;
    city: string;
    region: string;
    postalCode: string;
    country: string;
  };
  providerGeo?: { lat: number; lng: number };
  providerRating?: number;
  providerReviewCount?: number;
  warranty?: string;
  images?: string[];
  tags?: string[];
  url: string;
}

export function serviceSchema(data: ServiceData) {
  const currency = data.currency || 'BRL';
  const availabilityMap: Record<string, string> = {
    available: 'https://schema.org/InStock',
    limited: 'https://schema.org/LimitedAvailability',
    unavailable: 'https://schema.org/OutOfStock',
  };

  const salePrice = data.price;
  const basePrice = data.originalPrice || data.price;
  const hasDiscount = data.discountPercentage && data.discountPercentage > 0;

  const offers: Offer[] = [
    {
      '@type': 'Offer',
      '@id': `${data.url}#offer`,
      name: data.name,
      url: data.url,
      priceCurrency: currency,
      price: salePrice,
      availability: availabilityMap[data.availability] || 'https://schema.org/InStock',
      eligibleRegion: data.areaServed?.map((area) => ({
        '@type': 'AdministrativeArea',
        name: area,
      })) || [{ '@type': 'Country', name: 'BR' }],
      seller: {
        '@type': 'LocalBusiness',
        name: data.providerName,
        '@id': data.providerUrl,
        telephone: data.providerPhone,
        address: data.providerAddress
          ? {
              '@type': 'PostalAddress',
              streetAddress: data.providerAddress.street,
              addressLocality: data.providerAddress.city,
              addressRegion: data.providerAddress.region,
              postalCode: data.providerAddress.postalCode,
              addressCountry: data.providerAddress.country,
            }
          : undefined,
        geo: data.providerGeo
          ? {
              '@type': 'GeoCoordinates',
              latitude: data.providerGeo.lat,
              longitude: data.providerGeo.lng,
            }
          : undefined,
        aggregateRating: data.providerRating && data.providerReviewCount
          ? {
              '@type': 'AggregateRating',
              ratingValue: data.providerRating,
              reviewCount: data.providerReviewCount,
              bestRating: 5,
              worstRating: 1,
            }
          : undefined,
      },
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        priceCurrency: currency,
        price: salePrice,
        maxPrice: hasDiscount && data.originalPrice ? data.originalPrice : undefined,
        valueAddedTaxIncluded: true,
      },
      warranty: data.warranty
        ? {
            '@type': 'WarrantyPromise',
            durationOfWarranty: data.warranty,
          }
        : undefined,
      description: data.description,
    },
  ];

  if (hasDiscount && data.originalPrice) {
    offers.unshift({
      '@type': 'Offer',
      '@id': `${data.url}#original-offer`,
      name: `${data.name} (Preço original)`,
      url: data.url,
      priceCurrency: currency,
      price: data.originalPrice,
      availability: 'https://schema.org/InStock',
      eligibleRegion: { '@type': 'Country', name: 'BR' },
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        priceCurrency: currency,
        price: data.originalPrice,
        valueAddedTaxIncluded: true,
      },
    });
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    '@id': `${data.url}#service`,
    name: data.name,
    description: data.description,
    category: data.category,
    serviceType: data.type || 'repair',
    provider: {
      '@type': 'LocalBusiness',
      name: data.providerName,
      '@id': data.providerUrl,
      telephone: data.providerPhone,
      address: data.providerAddress
        ? {
            '@type': 'PostalAddress',
            streetAddress: data.providerAddress.street,
            addressLocality: data.providerAddress.city,
            addressRegion: data.providerAddress.region,
            postalCode: data.providerAddress.postalCode,
            addressCountry: data.providerAddress.country,
          }
        : undefined,
      geo: data.providerGeo
        ? {
            '@type': 'GeoCoordinates',
            latitude: data.providerGeo.lat,
            longitude: data.providerGeo.lng,
          }
        : undefined,
      areaServed: data.areaServed?.map((area) => ({
        '@type': 'City',
        name: area,
      })) || undefined,
      aggregateRating: data.providerRating && data.providerReviewCount
        ? {
            '@type': 'AggregateRating',
            ratingValue: data.providerRating,
            reviewCount: data.providerReviewCount,
            bestRating: 5,
            worstRating: 1,
          }
        : undefined,
    },
    offers,
    image: data.images?.[0] || undefined,
    images: data.images?.slice(1) || undefined,
    areaServed: data.areaServed?.map((area) => ({
      '@type': 'City',
      name: area,
    })) || undefined,
    availableChannel: {
      '@type': 'ServiceChannel',
      serviceUrl: data.url,
      servicePhone: data.providerPhone,
      availableLanguage: ['Portuguese'],
    },
    additionalProperty: data.tags?.map((tag) => ({
      '@type': 'PropertyValue',
      name: 'Tag',
      value: tag,
    })),
  };
}

// ============================================================
// LOCALBUSINESS SCHEMA (Busca Local / Google Maps)
// ============================================================

export interface LocalBusinessData {
  name: string;
  url: string;
  description: string;
  telephone: string;
  email?: string;
  logo: string;
  image: string;
  address: {
    streetAddress: string;
    addressLocality: string;
    addressRegion: string;
    postalCode: string;
    addressCountry: string;
  };
  geo: {
    latitude: number;
    longitude: number;
  };
  areaServed: Array<string | { '@type': string; name: string }>;
  priceRange: string;
  openingHours: Array<{
    dayOfWeek: string | string[];
    opens: string;
    closes: string;
  }>;
  brands?: string[];
  sameAs?: string[];
  aggregateRating?: {
    ratingValue: number;
    reviewCount: number;
  };
  department?: Array<{
    name: string;
    description: string;
    url: string;
    telephone: string;
    openingHours: Array<{ dayOfWeek: string | string[]; opens: string; closes: string }>;
  }>;
}

export function localBusinessSchema(data: LocalBusinessData) {
  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': `${data.url}#business`,
    name: data.name,
    description: data.description,
    url: data.url,
    telephone: data.telephone,
    email: data.email,
    logo: data.logo,
    image: data.image,
    address: {
      '@type': 'PostalAddress',
      streetAddress: data.address.streetAddress,
      addressLocality: data.address.addressLocality,
      addressRegion: data.address.addressRegion,
      postalCode: data.address.postalCode,
      addressCountry: data.address.addressCountry,
    },
    geo: {
      '@type': 'GeoCoordinates',
      latitude: data.geo.latitude,
      longitude: data.geo.longitude,
    },
    areaServed: data.areaServed.map((area) =>
      typeof area === 'string' ? { '@type': 'City', name: area } : area
    ),
    priceRange: data.priceRange,
    openingHoursSpecification: data.openingHours.map((oh) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: Array.isArray(oh.dayOfWeek) ? oh.dayOfWeek : [oh.dayOfWeek],
      opens: oh.opens,
      closes: oh.closes,
    })),
    brands: data.brands,
    sameAs: data.sameAs,
    aggregateRating: data.aggregateRating
      ? {
          '@type': 'AggregateRating',
          ratingValue: data.aggregateRating.ratingValue,
          reviewCount: data.aggregateRating.reviewCount,
          bestRating: 5,
          worstRating: 1,
        }
      : undefined,
    department: data.department?.map((dept) => ({
      '@type': 'LocalBusiness',
      name: dept.name,
      description: dept.description,
      url: dept.url,
      telephone: dept.telephone,
      openingHoursSpecification: dept.openingHours.map((oh) => ({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: oh.dayOfWeek,
        opens: oh.opens,
        closes: oh.closes,
      })),
    })),
    hasMap: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${data.address.streetAddress}, ${data.address.addressLocality} - ${data.address.addressRegion}`
    )}`,
    paymentAccepted: ['Cash', 'Credit Card', 'Debit Card', 'PIX'],
    currenciesAccepted: 'BRL',
    slogan: 'Sua assistência técnica de confiança desde 2017',
  };
}

// ============================================================
// FAQPAGE SCHEMA
// ============================================================

export interface FAQItem {
  question: string;
  answer: string;
}

export function faqPageSchema(faqs: FAQItem[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  };
}

// ============================================================
// BREADCRUMB SCHEMA
// ============================================================

export interface BreadcrumbItem {
  name: string;
  url: string;
}

export function breadcrumbSchema(items: BreadcrumbItem[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

// ============================================================
// ORGANIZATION SCHEMA
// ============================================================

export function organizationSchema(data: {
  name: string;
  url: string;
  logo: string;
  sameAs: string[];
  contactPoint?: {
    telephone: string;
    contactType: string;
    availableLanguage: string[];
    areaServed: string;
  }[];
}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: data.name,
    url: data.url,
    logo: data.logo,
    sameAs: data.sameAs,
    contactPoint: data.contactPoint?.map((cp) => ({
      '@type': 'ContactPoint',
      telephone: cp.telephone,
      contactType: cp.contactType,
      availableLanguage: cp.availableLanguage,
      areaServed: cp.areaServed,
    })),
  };
}

// ============================================================
// HELPERS PARA METADATA NEXT.JS
// ============================================================

export function generateProductMetadata(data: ProductData): Metadata {
  const currency = data.currency || 'BRL';
  const formattedPrice = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
  }).format(data.price);

  return {
    title: `${data.name} | ${formattedPrice} | AR Consertos`,
    description: `${data.description.substring(0, 155)} ${formattedPrice}. ${data.stock ? `Em estoque: ${data.stock} unidades.` : 'Verifique disponibilidade.'}`,
    openGraph: {
      title: data.name,
      description: `${data.description.substring(0, 155)} ${formattedPrice}`,
      url: data.url,
      images: data.images?.[0] ? [{ url: data.images[0], width: 1200, height: 630, alt: data.name }] : [],
      siteName: 'AR Consertos',
    } as any,
    twitter: {
      card: 'summary_large_image',
      title: `${data.name} | ${formattedPrice}`,
      description: `${data.description.substring(0, 155)} ${formattedPrice}`,
      images: data.images?.[0] ? [data.images[0]] : [],
      site: '@arconsertos',
      creator: '@arconsertos',
    },
    other: {
      'product:price:amount': String(data.price),
      'product:price:currency': currency,
      'product:availability': data.availability === 'in_stock' ? 'instock' : data.availability,
      'product:retailer_item_id': String(data.id),
      'product:brand': data.brand || 'AR Consertos',
      'product:condition': data.condition || 'new',
    },
  };
}

export function generateServiceMetadata(data: ServiceData): Metadata {
  const currency = data.currency || 'BRL';
  const formattedPrice = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency,
  }).format(data.price);

  return {
    title: `${data.name} | ${formattedPrice} | AR Consertos`,
    description: `${data.description.substring(0, 155)} ${formattedPrice}. Agende seu conserto.`,
    openGraph: {
      title: data.name,
      description: `${data.description.substring(0, 155)} ${formattedPrice}`,
      url: data.url,
      images: data.images?.[0] ? [{ url: data.images[0], width: 1200, height: 630, alt: data.name }] : [],
      siteName: 'AR Consertos',
    } as any,
    twitter: {
      card: 'summary_large_image',
      title: `${data.name} | ${formattedPrice}`,
      description: `${data.description.substring(0, 155)} ${formattedPrice}`,
      images: data.images?.[0] ? [data.images[0]] : [],
    },
    other: {
      'service:price:amount': String(data.price),
      'service:price:currency': currency,
      'service:availability': data.availability,
    },
  };
}