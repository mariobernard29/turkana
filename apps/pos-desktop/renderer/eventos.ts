// Avisos internos de la ventana: lo que en la web era router.refresh() y
// router.push(). Aquí no hay servidor que vuelva a pintar: la app vuelve a
// cargar sus datos y cambia de pantalla.
//
// Las pantallas se nombran con las mismas rutas de la web (/pos, /pos/asistencia,
// /admin/ventas/<id>…): así los componentes compartidos, que enlazan con esas
// rutas, funcionan igual aquí.
const bus = new EventTarget();

export const refrescar = () => bus.dispatchEvent(new Event("refrescar"));
export const navegar = (ruta: string) => bus.dispatchEvent(new CustomEvent<string>("navegar", { detail: ruta }));

export function alRefrescar(fn: () => void): () => void {
  bus.addEventListener("refrescar", fn);
  return () => bus.removeEventListener("refrescar", fn);
}
export function alNavegar(fn: (ruta: string) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<string>).detail);
  bus.addEventListener("navegar", h);
  return () => bus.removeEventListener("navegar", h);
}

/** La ruta sin la parte de búsqueda (?canal=pos…), y la búsqueda aparte. */
export function partirRuta(ruta: string): { camino: string; params: URLSearchParams } {
  const [camino, q] = ruta.split("?");
  return { camino: camino.replace(/\/+$/, "") || "/", params: new URLSearchParams(q ?? "") };
}

// Para las capturas de desarrollo (TURKANA_CAPTURA_JS): cambiar de pantalla
// desde fuera de React. Sólo navega, no da acceso a nada más.
(window as unknown as { __navegar?: typeof navegar }).__navegar = navegar;
