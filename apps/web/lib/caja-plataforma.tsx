"use client";

// Lo que /caja le pone al punto de venta de @turkana/pos-ui. Es la pareja de
// lib/pos-plataforma.tsx (el /pos de siempre), pero sin interruptor y sin
// servidor: todo va por @turkana/core/pos-client, desde el navegador, con la
// sesión de la cajera. Igual que la caja de escritorio
// (apps/pos-desktop/renderer/plataforma.tsx), salvo que aquí no hay socket a la
// impresora: los tickets van a la cola `print_jobs` y los saca la PC del
// mostrador, o el diálogo del navegador si nadie contesta.
//
// /caja NO importa components/pos.tsx ni lib/pos-plataforma.tsx: ésos configuran
// el POS con las server actions al cargarse, y el último en configurar gana.
import { useEffect, useMemo, useRef } from "react";
import { configurarPos, type PosRouter } from "@turkana/pos-ui/plataforma";
import type { PosApi } from "@turkana/pos-ui/api";
import { getRegisterId, setRegisterId } from "@turkana/pos-ui/offline/device";
import * as cliente from "@turkana/core/pos-client";
import { loadRegister } from "@turkana/core/pos-pantalla";
import { createClient } from "@/lib/supabase/client";
import { productImageUrl } from "@/lib/utils";

// Mismo ajuste de genéricos que en lib/pos-api.ts.
type Sesion = Parameters<typeof cliente.chargeSale>[0];
let conexion: Sesion | null = null;
export const db = (): Sesion => (conexion ??= createClient() as unknown as Sesion);

// La caja de este equipo vive en localStorage (el mismo espejo que ya usa /pos).
const caja = () => getRegisterId();

// Navegación interna de /caja: no hay rutas de Next detrás, sólo la vista que
// se pinta ("/pos" o "/pos/asistencia", los mismos nombres que usan los
// componentes) y una recarga de datos.
type Oyente<T> = (v: T) => void;
const alRefrescarSet = new Set<Oyente<void>>();
const alNavegarSet = new Set<Oyente<string>>();
export const refrescar = () => alRefrescarSet.forEach((f) => f());
export const navegar = (ruta: string) => alNavegarSet.forEach((f) => f(ruta));
export function alRefrescar(f: () => void) { alRefrescarSet.add(f); return () => { alRefrescarSet.delete(f); }; }
export function alNavegar(f: (r: string) => void) { alNavegarSet.add(f); return () => { alNavegarSet.delete(f); }; }

const api: PosApi = {
  chargeSale: (i) => cliente.chargeSale(db(), i),
  openSession: (i) => cliente.openSession(db(), i),
  getSessionTotals: (i) => cliente.getSessionTotals(db(), i),
  closeSession: (i) => cliente.closeSession(db(), i),
  getCajaInfo: (i) => cliente.getCajaInfo(db(), i),
  createCashDrop: (i) => cliente.createCashDrop(db(), i),
  registerCashEntry: (i) => cliente.registerCashEntry(db(), i),
  precut: (i) => cliente.precut(db(), i),
  createLayawayFromCart: (i) => cliente.createLayawayFromCart(db(), i),
  addLayawayPayment: (i) => cliente.addLayawayPayment(db(), i),
  convertLayaway: (i) => cliente.convertLayaway(db(), i),
  createCreditAccount: (i) => cliente.createCreditAccount(db(), i),
  addCreditPayment: (i) => cliente.addCreditPayment(db(), i),
  getAccountsData: (q) => cliente.getAccountsData(db(), q),
  registerExchange: (i) => cliente.registerExchange(db(), i),
  processSyncBatch: (d, ops) => cliente.processSyncBatch(db(), d, ops),
  searchCustomers: (q) => cliente.searchCustomers(db(), q),
  createPosCustomer: (i) => cliente.createPosCustomer(db(), i),
  getOpenSessionInfo: (i) => cliente.getOpenSessionInfo(db(), i),
  getPrinterStatus: () => cliente.getPrinterStatus(db(), caja()),
  enqueuePrint: (i) => cliente.enqueuePrint(db(), caja(), i),
  punch: (i) => cliente.punch(db(), caja(), i),
  selectRegister: async (registerId) => {
    const r = await loadRegister(db(), registerId);
    if (!r) return { ok: false, error: "Esa caja ya no existe" };
    setRegisterId(registerId);
    return { ok: true };
  },
  forgetRegister: async () => {
    localStorage.removeItem("turkana_register_id");
    return { ok: true };
  },
};

// Refresco en vivo sin servidor: Realtime avisa y la página vuelve a pedir sus
// datos a la base. En /pos esto era un router.refresh(), que volvía a ejecutar
// la página completa en Vercel con cada cambio de existencias.
function useLiveRefresh(tablas: string[]) {
  const clave = tablas.join(",");
  const espera = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const disparar = () => {
      if (espera.current) clearTimeout(espera.current);
      espera.current = setTimeout(refrescar, 800);
    };
    const canal = db().channel(`caja-vivo-${clave}`);
    for (const t of clave.split(",")) {
      canal.on("postgres_changes", { event: "*", schema: "public", table: t }, disparar);
    }
    canal.subscribe();
    const respaldo = setInterval(refrescar, 600_000);
    return () => {
      clearInterval(respaldo);
      if (espera.current) clearTimeout(espera.current);
      void db().removeChannel(canal);
    };
  }, [clave]);
}

function useRouter(): PosRouter {
  return useMemo(() => ({ refresh: refrescar, push: (href: string) => navegar(href) }), []);
}

function Link({ href, className, children }: { href: string; className?: string; children?: React.ReactNode }) {
  return (
    <a href={href} className={className} onClick={(e) => { e.preventDefault(); navegar(href); }}>
      {children}
    </a>
  );
}

function Image({ src, alt, fill, className }: { src: string; alt: string; fill?: boolean; sizes?: string; className?: string }) {
  const estilo = fill ? { position: "absolute" as const, inset: 0, width: "100%", height: "100%" } : undefined;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={className} style={estilo} loading="lazy" />;
}

configurarPos({ api, useRouter, useLiveRefresh, Link, Image, imageUrl: productImageUrl });
