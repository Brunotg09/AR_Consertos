import type { MetadataRoute } from 'next';
import { createClient } from '@supabase/supabase-js';
import { productUrl } from '@/lib/slugify';

const baseUrl = 'https://ar-consertos.vercel.app';

function toSlug(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function formatDate(date: string | Date): string {
  return new Date(date).toISOString().split('T')[0];
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const oneYearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDay());

  const staticPages: MetadataRoute.Sitemap = [
    {
      url: baseUrl,
      lastModified: now,
      changeFrequency: 'daily',
      priority: 1,
    },
    {
      url: `${baseUrl}/servicos`,
      lastModified: now,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
    {
      url: `${baseUrl}/inverter`,
      lastModified: now,
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/produtos`,
      lastModified: now,
      changeFrequency: 'weekly',
      priority: 0.8,
    },
    {
      url: `${baseUrl}/contato`,
      lastModified: now,
      changeFrequency: 'monthly',
      priority: 0.7,
    },
    {
      url: `${baseUrl}/politica-de-privacidade`,
      lastModified: oneYearAgo,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/termos-de-uso`,
      lastModified: oneYearAgo,
      changeFrequency: 'yearly',
      priority: 0.3,
    },
  ];

  let entries: MetadataRoute.Sitemap = [];

  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !anonKey) {
      return staticPages;
    }
    const supabase = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Buscar serviços ativos com updated_at para lastmod
    const { data: services, error: servicesError } = await supabase
      .from('services')
      .select('id, name, category, type, service_id, updated_at')
      .eq('active', true)
      .order('updated_at', { ascending: false });

    if (!servicesError && services) {
      const servicePages: MetadataRoute.Sitemap = services.map((service) => {
        const catSlug = toSlug(service.category);
        const serviceSlug = service.service_id || toSlug(service.name);
        return {
          url: `${baseUrl}/servico/${catSlug}/${serviceSlug}`,
          lastModified: service.updated_at ? new Date(service.updated_at) : new Date(),
          changeFrequency: 'weekly' as const,
          priority: 0.7,
        };
      });
      entries = [...entries, ...servicePages];
    }

    // Buscar produtos ativos com updated_at
    const { data: products, error: productsError } = await supabase
      .from('products')
      .select('id, name, updated_at, category, price, stock')
      .eq('active', true)
      .gt('stock', 0) // Apenas produtos em estoque
      .order('updated_at', { ascending: false });

    if (!productsError && products) {
      const productPages: MetadataRoute.Sitemap = products.map((product) => ({
        url: `${baseUrl}${productUrl(product.id, product.name)}`,
        lastModified: product.updated_at ? new Date(product.updated_at) : new Date(),
        changeFrequency: 'weekly' as const,
        priority: 0.6,
      }));
      entries = [...entries, ...productPages];
    }

    // Buscar categorias de serviços para páginas de categoria
    const { data: categories } = await supabase
      .from('services')
      .select('category')
      .eq('active', true);

    if (categories) {
      const uniqueCategories = Array.from(new Set(categories.map((c) => c.category).filter(Boolean)));
      const categoryPages: MetadataRoute.Sitemap = uniqueCategories.map((category) => ({
        url: `${baseUrl}/servicos/${toSlug(category!)}`,
        lastModified: now,
        changeFrequency: 'weekly' as const,
        priority: 0.6,
      }));
      entries = [...entries, ...categoryPages];
    }
  } catch (error) {
    console.error('Erro ao gerar sitemap dinâmico:', error);
  }

  return [...staticPages, ...entries];
}