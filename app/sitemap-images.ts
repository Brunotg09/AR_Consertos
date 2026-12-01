import type { MetadataRoute } from 'next';
import { createServerSupabase } from '@/lib/supabase-server';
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

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = [];

  try {
    const supabase = createServerSupabase();

    // Buscar produtos com imagens para image sitemap
    const { data: products } = await supabase
      .from('products')
      .select('id, name, images')
      .eq('active', true)
      .gt('stock', 0);

    if (products) {
      for (const product of products) {
        if (product.images && Array.isArray(product.images)) {
          for (let i = 0; i < product.images.length; i++) {
            const imageUrl = product.images[i];
            if (imageUrl && imageUrl.startsWith('http')) {
              entries.push({
                url: imageUrl,
                lastModified: new Date(),
                changeFrequency: 'monthly' as const,
                priority: 0.5,
              });
            }
          }
        }
      }
    }

    // Buscar serviços com imagens
    const { data: services } = await supabase
      .from('services')
      .select('id, name, category, type, service_id, images')
      .eq('active', true);

    if (services) {
      for (const service of services) {
        if (service.images && Array.isArray(service.images)) {
          for (const imageUrl of service.images) {
            if (imageUrl && imageUrl.startsWith('http')) {
              entries.push({
                url: imageUrl,
                lastModified: new Date(),
                changeFrequency: 'monthly' as const,
                priority: 0.5,
              });
            }
          }
        }
      }
    }
  } catch (error) {
    console.error('Erro ao gerar image sitemap:', error);
  }

  return entries;
}