// `cn`, `formatMXN`, `IVA_RATE` e `ivaBreakdown` viven en @turkana/core: los usan
// también el punto de venta de escritorio y la caja del iPad.
export { cn, formatMXN, IVA_RATE, ivaBreakdown } from "@turkana/core/utils";

// Lo que sí es propio de la web: las URL públicas del Storage se arman con la
// variable de entorno de Next.
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;

// URL pública de una imagen en el bucket product-images.
export function productImageUrl(path: string) {
  return `${SUPABASE_URL}/storage/v1/object/public/product-images/${path}`;
}

// URL pública de una imagen en el bucket brand (hero, banners, marketing).
export function brandImageUrl(path: string) {
  return `${SUPABASE_URL}/storage/v1/object/public/brand/${path}`;
}
