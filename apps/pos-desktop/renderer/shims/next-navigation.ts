// next/navigation para los componentes del admin web que la app reutiliza.
import { useMemo } from "react";
import { navegar, refrescar } from "../eventos";

export function useRouter() {
  return useMemo(() => ({
    push: (href: string) => navegar(href),
    replace: (href: string) => navegar(href),
    refresh: refrescar,
    back: () => history.back(),
    forward: () => history.forward(),
    prefetch: () => {},
  }), []);
}

let rutaActual = "/admin";
export const fijarRutaActual = (r: string) => { rutaActual = r; };
export const usePathname = () => rutaActual.split("?")[0];
export const useSearchParams = () => new URLSearchParams(rutaActual.split("?")[1] ?? "");
export function notFound(): never { throw new Error("No existe"); }
export function redirect(href: string): never { navegar(href); throw new Error("redirect"); }
