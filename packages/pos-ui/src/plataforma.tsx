// Lo que cada aplicación le pone al punto de venta.
//
// Los componentes de este paquete no saben si corren en Next (el POS web de
// Vercel y la caja del iPad) o en Electron. Lo que cambia entre uno y otro —por
// dónde habla con la base, cómo se navega, cómo se pinta un enlace o una imagen,
// cómo se refresca la pantalla— lo pone la aplicación una sola vez, al cargar,
// con `configurarPos`. En la web eso vive en apps/web/lib/pos-plataforma.ts.
//
// Es un módulo y no un contexto de React a propósito: `print-direct` y el
// identificador del equipo también los usan pantallas del admin que no están
// dentro del POS, y además hay llamadas fuera de render.
import type { ComponentType, ReactNode } from "react";
import type { PosApi } from "./api";
import type { CachedProduct, OutboxOp } from "./offline/tipos";

export type PosRouter = { refresh(): void; push(href: string): void };

export type PosPlataforma = {
  api: PosApi;
  /** Hook: navegación de la app (en Next, `useRouter` de next/navigation). */
  useRouter: () => PosRouter;
  /** Hook: volver a pedir los datos cuando cambian estas tablas. */
  useLiveRefresh: (tablas: string[]) => void;
  Link: ComponentType<{ href: string; className?: string; children?: ReactNode }>;
  Image: ComponentType<{ src: string; alt: string; fill?: boolean; sizes?: string; className?: string }>;
  /** URL pública de una foto de producto (bucket product-images). */
  imageUrl: (path: string) => string;
  /**
   * Dónde guardar el catálogo y las ventas sin conexión. Sin esto se usa
   * IndexedDB del navegador (la web y el iPad); Electron lo manda a su SQLite.
   */
  almacen?: AlmacenSinConexion;
  /** La app le habla a la impresora por la red de la tienda: imprime sin internet. */
  impresionLocal?: boolean;
};

// La misma forma que las funciones de offline/db.ts, que son las que la usan.
export type AlmacenSinConexion = {
  cacheProducts(ps: CachedProduct[]): Promise<void>;
  getCachedProducts(): Promise<CachedProduct[]>;
  enqueueSale(op: OutboxOp): Promise<void>;
  getPendingOps(): Promise<OutboxOp[]>;
  markOp(clientOpId: string, status: OutboxOp["status"], error?: string): Promise<void>;
  statusCounts(): Promise<{ pending: number; conflict: number }>;
};

/** El almacén de la app, o null si no puso uno (entonces va IndexedDB). */
export const almacenDeLaApp = (): AlmacenSinConexion | null => actual?.almacen ?? null;

let actual: PosPlataforma | null = null;

export function configurarPos(p: PosPlataforma): void {
  actual = p;
}

export function plataforma(): PosPlataforma {
  if (!actual) {
    throw new Error("El punto de venta no está configurado: falta llamar configurarPos() al cargar la app.");
  }
  return actual;
}

// Atajos con la misma forma que lo que reemplazan, para que los componentes
// cambien sólo de dónde importan.
export const useRouter = (): PosRouter => plataforma().useRouter();
export const useLiveRefresh = (tablas: string[]): void => plataforma().useLiveRefresh(tablas);
export const productImageUrl = (path: string): string => plataforma().imageUrl(path);

export function Link(props: { href: string; className?: string; children?: ReactNode }) {
  const L = plataforma().Link;
  return <L {...props} />;
}

export function Image(props: { src: string; alt: string; fill?: boolean; sizes?: string; className?: string }) {
  const I = plataforma().Image;
  return <I {...props} />;
}
