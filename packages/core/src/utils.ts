// Ayudantes sin dependencias de framework: sirven igual en Next, en el renderer
// de Electron y en un script de Node.
//
// Las URL de imágenes NO viven aquí: necesitan la URL de Supabase, que cada
// aplicación lee a su manera (`process.env` en Next, `import.meta.env` en Vite).
// Ver `apps/web/lib/utils.ts`.
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Formatea centavos MXN a moneda.
export function formatMXN(cents: number) {
  return new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
  }).format(cents / 100);
}

// IVA: los precios se guardan y muestran con IVA INCLUIDO. Esta función
// desglosa un total para mostrarlo en tickets/facturas (base + IVA).
export const IVA_RATE = 0.16;
export function ivaBreakdown(totalCents: number) {
  const base = Math.round(totalCents / (1 + IVA_RATE));
  return { base, iva: totalCents - base, total: totalCents };
}
