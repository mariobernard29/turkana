// Lo que Electron le pone al punto de venta de @turkana/pos-ui. Es la pareja de
// apps/web/lib/pos-plataforma.tsx, sin interruptor: aquí todo va por
// pos-client, con la sesión de la cajera.
import { useEffect, useMemo, useRef } from "react";
import { configurarPos, type AlmacenSinConexion, type PosRouter } from "@turkana/pos-ui/plataforma";
import type { CachedProduct, OutboxOp } from "@turkana/pos-ui/offline/tipos";
import type { PosApi } from "@turkana/pos-ui/api";
import * as cliente from "@turkana/core/pos-client";
import { resolvePrinter } from "@turkana/core/print-queue";
import { loadRegister } from "@turkana/core/pos-pantalla";
import { db, SUPABASE_URL } from "./supabase";
import { navegar, refrescar, vistaDeRuta } from "./eventos";

// Qué caja es este equipo. La fuente es config.json (proceso principal); aquí
// se tiene a la mano porque varias llamadas la necesitan sin esperar.
let caja: string | null = null;
export const cajaActual = () => caja;
export async function cargarCaja(): Promise<string | null> {
  caja = (await window.turkana.config.get()).registerId;
  return caja;
}

async function impresoraDeLaCaja() {
  const p = await resolvePrinter(db, caja);
  return p?.host ? { ...p, host: p.host, port: p.port ?? 9100 } : null;
}

const api: PosApi = {
  chargeSale: (i) => cliente.chargeSale(db, i),
  openSession: (i) => cliente.openSession(db, i),
  getSessionTotals: (i) => cliente.getSessionTotals(db, i),
  closeSession: (i) => cliente.closeSession(db, i),
  getCajaInfo: (i) => cliente.getCajaInfo(db, i),
  createCashDrop: (i) => cliente.createCashDrop(db, i),
  registerCashEntry: (i) => cliente.registerCashEntry(db, i),
  precut: (i) => cliente.precut(db, i),
  createLayawayFromCart: (i) => cliente.createLayawayFromCart(db, i),
  addLayawayPayment: (i) => cliente.addLayawayPayment(db, i),
  convertLayaway: (i) => cliente.convertLayaway(db, i),
  createCreditAccount: (i) => cliente.createCreditAccount(db, i),
  addCreditPayment: (i) => cliente.addCreditPayment(db, i),
  getAccountsData: (q) => cliente.getAccountsData(db, q),
  registerExchange: (i) => cliente.registerExchange(db, i),
  processSyncBatch: (d, ops) => cliente.processSyncBatch(db, d, ops),
  searchCustomers: (q) => cliente.searchCustomers(db, q),
  createPosCustomer: (i) => cliente.createPosCustomer(db, i),
  getOpenSessionInfo: (i) => cliente.getOpenSessionInfo(db, i),
  punch: (i) => cliente.punch(db, caja, i),

  // El estado de la impresora sale de preguntarle a ELLA (un socket de 300 ms),
  // no del latido del agente: es lo que de verdad importa antes de cobrar.
  getPrinterStatus: async () => {
    const estado = await cliente.getPrinterStatus(db, caja);
    const imp = await impresoraDeLaCaja().catch(() => null);
    if (!imp) return estado;
    const contesta = await window.turkana.impresora.probar(imp.host, imp.port);
    return { ...estado, online: contesta, stale: contesta ? false : estado.stale };
  },

  // Directo por TCP; si la impresora no contesta, a la cola (por si quien está
  // caído es el cable de esta PC y el agente sí la alcanza). Si eso también
  // falla, print-direct cae al ticket HTML.
  enqueuePrint: async (input) => {
    const imp = await impresoraDeLaCaja().catch(() => null);
    if (imp) {
      const r = await window.turkana.impresora.imprimir(imp.host, imp.port, input.payloadB64);
      if (r.ok) return { ok: true, jobId: "directo" };
      console.warn("[impresora] no contestó por la red local:", r.error);
    }
    return cliente.enqueuePrint(db, caja, input);
  },

  selectRegister: async (registerId) => {
    const r = await loadRegister(db, registerId);
    if (!r) return { ok: false, error: "Esa caja ya no existe" };
    await window.turkana.config.set({ registerId });
    caja = registerId;
    return { ok: true };
  },
  forgetRegister: async () => {
    await window.turkana.config.set({ registerId: null });
    caja = null;
    return { ok: true };
  },
};

// Refresco en vivo: los mismos cambios que escucha la web, pero en vez de
// volver a pintar desde un servidor, la app vuelve a cargar sus datos.
function useLiveRefresh(tablas: string[]) {
  const clave = tablas.join(",");
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const disparar = () => {
      if (espera.current) clearTimeout(espera.current);
      espera.current = setTimeout(refrescar, 800);
    };
    const canal = db.channel(`vivo-${clave}`);
    for (const t of clave.split(",")) {
      canal.on("postgres_changes", { event: "*", schema: "public", table: t }, disparar);
    }
    canal.subscribe();
    const respaldo = setInterval(refrescar, 600_000);
    return () => {
      clearInterval(respaldo);
      if (espera.current) clearTimeout(espera.current);
      void db.removeChannel(canal);
    };
  }, [clave]);
}

function useRouter(): PosRouter {
  return useMemo(() => ({ refresh: refrescar, push: (href: string) => navegar(vistaDeRuta(href)) }), []);
}

function Link({ href, className, children }: { href: string; className?: string; children?: React.ReactNode }) {
  return (
    <a href="#" className={className} onClick={(e) => { e.preventDefault(); navegar(vistaDeRuta(href)); }}>
      {children}
    </a>
  );
}

function Image({ src, alt, fill, className }: { src: string; alt: string; fill?: boolean; sizes?: string; className?: string }) {
  const estilo = fill ? { position: "absolute" as const, inset: 0, width: "100%", height: "100%" } : undefined;
  return <img src={src} alt={alt} className={className} style={estilo} loading="lazy" />;
}

// La cola sin conexión y el catálogo en caché van a SQLite, en el proceso
// principal (electron/local.ts), no a IndexedDB: una venta cobrada sin internet
// es dinero que ya está en el cajón, y no puede depender de que nadie limpie los
// datos del navegador.
const avisarCola = () => window.dispatchEvent(new Event("turkana-outbox"));
const almacen: AlmacenSinConexion = {
  cacheProducts: (ps) => window.turkana.local.guardar("catalogo", ps),
  getCachedProducts: async () => ((await window.turkana.local.leer("catalogo"))?.valor as CachedProduct[] | undefined) ?? [],
  enqueueSale: async (op) => { await window.turkana.local.outbox.poner(op); avisarCola(); },
  getPendingOps: async () => (await window.turkana.local.outbox.pendientes()) as OutboxOp[],
  markOp: async (id, status, error) => { await window.turkana.local.outbox.marcar(id, status, error); avisarCola(); },
  statusCounts: () => window.turkana.local.outbox.conteo(),
};

configurarPos({
  almacen,
  api,
  useRouter,
  useLiveRefresh,
  Link,
  Image,
  imageUrl: (path) => `${SUPABASE_URL}/storage/v1/object/public/product-images/${path}`,
});
