// Avisos internos de la ventana: lo que en la web era router.refresh() y
// router.push(). Aquí no hay servidor que vuelva a pintar: la app vuelve a
// cargar sus datos y cambia de vista.
export type Vista = "pos" | "asistencia";

const bus = new EventTarget();

export const refrescar = () => bus.dispatchEvent(new Event("refrescar"));
export const navegar = (v: Vista) => bus.dispatchEvent(new CustomEvent<Vista>("navegar", { detail: v }));

export function alRefrescar(fn: () => void): () => void {
  bus.addEventListener("refrescar", fn);
  return () => bus.removeEventListener("refrescar", fn);
}
export function alNavegar(fn: (v: Vista) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<Vista>).detail);
  bus.addEventListener("navegar", h);
  return () => bus.removeEventListener("navegar", h);
}

// De las rutas de la web a las vistas de aquí.
export const vistaDeRuta = (href: string): Vista => (href.startsWith("/pos/asistencia") ? "asistencia" : "pos");
