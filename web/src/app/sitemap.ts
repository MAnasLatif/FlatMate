import type { MetadataRoute } from 'next';

import { site } from '@/lib/site';

const routes = ['', '/features', '/support', '/privacy', '/terms', '/delete-account'];

export default function sitemap(): MetadataRoute.Sitemap {
  return routes.map((route) => ({
    url: `${site.url}${route}`,
    changeFrequency: 'monthly',
    priority: route === '' ? 1 : 0.6,
  }));
}
