// Los formularios de filtros del admin eran GET de HTML: el navegador armaba
// la URL. Como vistas de cliente (las comparte la caja de escritorio, donde no
// hay URL que navegar) el formulario arma la misma consulta y navega con el
// router: en la web es /admin/…?…, en la app la ruta interna equivalente.
import type { FormEvent } from "react";

export function enviarFiltros(e: FormEvent<HTMLFormElement>, router: { push: (href: string) => void }, ruta: string) {
  e.preventDefault();
  const q = new URLSearchParams();
  for (const [k, v] of new FormData(e.currentTarget)) if (typeof v === "string" && v) q.set(k, v);
  router.push(q.size ? `${ruta}?${q}` : ruta);
}
