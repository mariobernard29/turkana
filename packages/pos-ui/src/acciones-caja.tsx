// Accesos rápidos a la caja desde fuera de la pantalla de venta (la barra de
// arriba de la app de escritorio, las teclas F). La pantalla de venta es la que
// tiene las ventanas (gasto, resguardo, corte…) y su estado; aquí sólo se le
// pide que abra una.
//
// Si la pantalla todavía no está montada (se pidió desde el admin), el pedido
// queda guardado y la pantalla lo toma en cuanto aparece. Un pedido viejo no se
// cumple: pasados unos segundos se descarta, para que no se abra un corte
// "solo" mucho después de haberlo pedido.
import { useEffect, useRef } from "react";

export type AccionCaja = "gasto" | "caja" | "corte" | "cuentas" | "cambios" | "descuento" | "servicio" | "calculadora";

/** Las que necesitan la base: sin internet no se abren (igual que en el menú). */
export const ACCIONES_CON_RED: ReadonlySet<AccionCaja> = new Set(["gasto", "caja", "corte", "cuentas", "cambios"]);

const VIGENCIA_MS = 5000;
const bus = new EventTarget();
let pendiente: { accion: AccionCaja; el: number } | null = null;

export function pedirAccionCaja(accion: AccionCaja) {
  pendiente = { accion, el: Date.now() };
  bus.dispatchEvent(new Event("accion"));
}

/** Para la pantalla de venta: recibe los pedidos mientras está montada. */
export function useAccionCaja(abrir: (accion: AccionCaja) => void) {
  const ref = useRef(abrir);
  ref.current = abrir;
  useEffect(() => {
    const tomar = () => {
      const p = pendiente;
      pendiente = null;
      if (p && Date.now() - p.el < VIGENCIA_MS) ref.current(p.accion);
    };
    tomar();
    bus.addEventListener("accion", tomar);
    return () => bus.removeEventListener("accion", tomar);
  }, []);
}
