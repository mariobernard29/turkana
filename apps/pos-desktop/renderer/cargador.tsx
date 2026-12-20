// La pantalla de carga con el logo. Su estilo (.carga…) vive en index.html, no en
// styles.css: la misma pantalla está escrita ahí para que se vea desde el primer
// instante, antes de que cargue el código. Al entrar React, sigue igual.
import { useEffect, useState } from "react";

export type Paso = { texto: string; listo: boolean };

const TARDA_MS = 12_000;

export function Cargador({ pasos }: { pasos: Paso[] }) {
  // Nunca una espera muda: si algo tarda de más, se dice qué revisar.
  const [tarda, setTarda] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setTarda(true), TARDA_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="carga" role="status" aria-live="polite">
      <img src="./logo-turkana.png" alt="Turkana Jewelry" />
      <div className="carga-barra"><span /></div>
      <ul>
        {pasos.map((p) => (
          <li key={p.texto} className={p.listo ? "listo" : undefined}>{p.listo ? "✓ " : ""}{p.texto}{p.listo ? "" : "…"}</li>
        ))}
      </ul>
      <p className="carga-tarda">{tarda ? "Está tardando más de lo normal. Revisa el internet de la tienda." : ""}</p>
    </div>
  );
}

/** El mismo logo, en chico, para una sección que carga dentro de la app. */
export function CargadorSeccion() {
  return (
    <div className="carga carga-seccion" role="status" aria-label="Cargando">
      <img src="./logo-turkana.png" alt="" />
      <div className="carga-barra"><span /></div>
    </div>
  );
}
