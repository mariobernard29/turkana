"use client";

// /caja: el punto de venta del iPad sin servidor. Lo que en /pos arman
// app/pos/layout.tsx y app/pos/page.tsx en Vercel, aquí lo arma el navegador
// con la sesión de la cajera, con la misma carga (@turkana/core/pos-pantalla) y
// los mismos componentes (@turkana/pos-ui). Es la pareja web de
// apps/pos-desktop/renderer/app.tsx.
//
// La página es estática: Vercel sólo entrega archivos. Los datos van del iPad a
// Supabase directo, bajo la RLS del personal.
import "@/lib/caja-plataforma";
import { useCallback, useEffect, useRef, useState } from "react";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { Clock, LayoutDashboard, LogOut, Wallet, WifiOff } from "lucide-react";
import { PosBootstrap } from "@turkana/pos-ui/pos-bootstrap";
import { PosRegisterPicker } from "@turkana/pos-ui/pos-register-picker";
import { PosOpen } from "@turkana/pos-ui/pos-open";
import { PosSale } from "@turkana/pos-ui/pos-sale";
import { AttendanceKiosk } from "@turkana/pos-ui/attendance-kiosk";
import { getRegisterId } from "@turkana/pos-ui/offline/device";
import {
  horasDeTurnoLargo, loadPickerRegisters, loadPos, loadRegister,
  type PickerRegister, type PosProduct,
} from "@turkana/core/pos-pantalla";
import { AVISO_SIN_ROL, rolDelToken } from "@turkana/core/token-rol";
import { alNavegar, alRefrescar, db, navegar } from "@/lib/caja-plataforma";

// Los mismos de lib/auth.ts (que es de servidor y no se puede importar aquí).
const STAFF_ROLES = ["super_admin", "admin", "gerente", "cajero", "inventarios", "atencion"];
const ENTRAR = "/login?redirect=%2Fcaja";

type Venta = {
  caja: { id: string; name: string }; turno: string;
  productos: PosProduct[]; categorias: { id: string; name: string }[]; horas: number | null;
};

type Pantalla =
  | { tipo: "cargando" }
  | { tipo: "error"; mensaje: string }
  | { tipo: "elegir-caja"; cajas: PickerRegister[] }
  | { tipo: "abrir-turno"; caja: { id: string; name: string } }
  | ({ tipo: "venta"; guardadaEl: string | null } & Venta);

// Lo último que se cargó, para abrir sin internet. localStorage y no IndexedDB:
// es un solo valor que se lee al arrancar, y el catálogo cabe de sobra.
const guardar = (clave: string, valor: unknown) => {
  try { localStorage.setItem(clave, JSON.stringify({ guardado: new Date().toISOString(), valor })); } catch { /* lleno */ }
};
const leer = <T,>(clave: string): { guardado: string; valor: T } | null => {
  try { const t = localStorage.getItem(clave); return t ? JSON.parse(t) : null; } catch { return null; }
};

type Perfil = { id: string; nombre: string; rol: string | null };

export function CajaApp() {
  // undefined = todavía no se sabe.
  const [perfil, setPerfil] = useState<Perfil | null | undefined>(undefined);
  const [sinRol, setSinRol] = useState(false);

  useEffect(() => {
    const revisar = async () => {
      const { data, error } = await db().auth.getSession();
      let id = data.session?.user.id ?? null;
      // Sin internet y con el token vencido no se puede renovar, pero la sesión
      // sigue guardada: se sigue cobrando a la cola y se renueva al volver la red.
      if (!id && error && isAuthRetryableFetchError(error)) id = leer<Perfil>("caja:perfil")?.valor.id ?? null;
      if (!id) { window.location.replace(ENTRAR); return; }
      if (data.session && !rolDelToken(data.session.access_token)) { setSinRol(true); return; }

      const guardado = leer<Perfil>("caja:perfil")?.valor;
      if (guardado?.id === id) setPerfil(guardado);
      const { data: p, error: e } = await db().from("profiles").select("full_name, roles(key)").eq("id", id).maybeSingle();
      if (e || !p) { if (guardado?.id !== id) setPerfil({ id, nombre: "", rol: null }); return; }
      const d = p as { full_name: string; roles: { key: string } | { key: string }[] | null };
      const rol = (Array.isArray(d.roles) ? d.roles[0]?.key : d.roles?.key) ?? null;
      const nuevo = { id, nombre: d.full_name, rol };
      guardar("caja:perfil", nuevo);
      setPerfil(nuevo);
    };
    void revisar();
    const { data } = db().auth.onAuthStateChange((evento) => {
      if (evento === "SIGNED_OUT") window.location.replace(ENTRAR);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (sinRol) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-[#e6e2da] p-10 text-center">
        <p className="max-w-lg text-ink">{AVISO_SIN_ROL}</p>
        <button onClick={() => void db().auth.signOut()} className="bg-ink px-5 py-2 text-sm uppercase tracking-wider text-cream">Salir</button>
      </div>
    );
  }
  if (perfil === undefined) return <div className="h-screen bg-[#e6e2da]" />;
  if (perfil && perfil.rol && !STAFF_ROLES.includes(perfil.rol)) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-[#e6e2da] p-10 text-center">
        <p className="text-ink">Esta cuenta no es del personal de la tienda.</p>
        <button onClick={() => void db().auth.signOut()} className="bg-ink px-5 py-2 text-sm uppercase tracking-wider text-cream">Entrar con otra cuenta</button>
      </div>
    );
  }
  return <Caja nombre={perfil?.nombre ?? ""} />;
}

// ¿Hay internet de verdad? navigator.onLine sólo dice si hay red local.
async function hayConexion(): Promise<boolean> {
  if (!navigator.onLine) return false;
  const { error } = await db().from("cash_registers").select("id").limit(1);
  return !error || !!error.code; // un error con código es de la base, no de la red
}

function Caja({ nombre }: { nombre: string }) {
  const [pantalla, setPantalla] = useState<Pantalla>({ tipo: "cargando" });
  const [ruta, setRuta] = useState("/pos");
  const cargando = useRef(false);

  const cargar = useCallback(async () => {
    if (cargando.current) return;
    cargando.current = true;
    try {
      const idCaja = getRegisterId();
      if (!(await hayConexion())) {
        const guardada = idCaja ? leer<Venta>(`caja:pantalla:${idCaja}`) : null;
        if (guardada) setPantalla({ tipo: "venta", guardadaEl: guardada.guardado, ...guardada.valor });
        else setPantalla({ tipo: "error", mensaje: "No hay internet y este equipo todavía no tiene datos guardados de la caja." });
        return;
      }
      const caja = await loadRegister(db(), idCaja);
      if (!caja) { setPantalla({ tipo: "elegir-caja", cajas: await loadPickerRegisters(db()) }); return; }
      const { session, products, categories } = await loadPos(db(), caja.id);
      if (!session) { setPantalla({ tipo: "abrir-turno", caja }); return; }
      const venta: Venta = {
        caja, turno: session.id, productos: products, categorias: categories,
        horas: await horasDeTurnoLargo(db(), session.opened_at),
      };
      setPantalla({ tipo: "venta", guardadaEl: null, ...venta });
      guardar(`caja:pantalla:${caja.id}`, venta);
    } catch (e) {
      setPantalla({ tipo: "error", mensaje: e instanceof Error ? e.message : String(e) });
    } finally {
      cargando.current = false;
    }
  }, []);

  useEffect(() => {
    void cargar();
    const a = alRefrescar(() => void cargar());
    const b = alNavegar(setRuta);
    const alVolver = () => void cargar();
    window.addEventListener("online", alVolver);
    return () => { a(); b(); window.removeEventListener("online", alVolver); };
  }, [cargar]);

  const nombreCaja = pantalla.tipo === "venta" || pantalla.tipo === "abrir-turno" ? pantalla.caja.name : null;

  return (
    <div className="flex h-screen flex-col bg-[#e6e2da]">
      <header className="flex items-center justify-between bg-ink px-5 py-3 text-cream">
        <div className="flex flex-col leading-none">
          <span className="font-serif text-xl tracking-wide text-white">TURKANA</span>
          <span className="mt-0.5 text-[10px] uppercase tracking-[0.3em] text-gold">{nombreCaja ?? "POS"}</span>
        </div>
        <div className="flex items-center gap-4">
          <PosBootstrap />
          <span className="text-sm text-cream/70">{nombre}</span>
          <button onClick={() => navegar("/pos")} className={`flex items-center gap-1.5 text-xs uppercase tracking-wider transition-colors ${ruta === "/pos" ? "text-gold" : "text-cream/60 hover:text-cream"}`}>
            <Wallet className="h-4 w-4" strokeWidth={1.5} /> Caja
          </button>
          <button onClick={() => navegar("/pos/asistencia")} className={`flex items-center gap-1.5 text-xs uppercase tracking-wider transition-colors ${ruta.startsWith("/pos/asistencia") ? "text-gold" : "text-cream/60 hover:text-cream"}`}>
            <Clock className="h-4 w-4" strokeWidth={1.5} /> Asistencia
          </button>
          {/* Página completa a propósito: el panel es otra aplicación. */}
          <a href="/admin" className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-cream/50 transition-colors hover:text-cream">
            <LayoutDashboard className="h-4 w-4" strokeWidth={1.5} /> Admin
          </a>
          <button onClick={() => void db().auth.signOut()} className="flex items-center gap-1.5 text-sm text-cream/60 transition-colors hover:text-cream">
            <LogOut className="h-4 w-4" strokeWidth={1.5} /> Salir
          </button>
        </div>
      </header>
      {pantalla.tipo === "venta" && pantalla.guardadaEl && (
        <div className="flex items-center justify-center gap-2 bg-amber-100 px-4 py-1.5 text-xs text-amber-900">
          <WifiOff className="h-3.5 w-3.5" strokeWidth={1.5} />
          Sin internet: catálogo y existencias del {new Date(pantalla.guardadaEl).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}.
          Las ventas se guardan en este equipo y se suben solas al volver la conexión.
        </div>
      )}
      <div className="min-h-0 flex-1">
        {ruta.startsWith("/pos/asistencia") ? <AttendanceKiosk /> : <Contenido pantalla={pantalla} reintentar={cargar} />}
      </div>
    </div>
  );
}

function Contenido({ pantalla, reintentar }: { pantalla: Pantalla; reintentar: () => void }) {
  switch (pantalla.tipo) {
    case "cargando":
      return <p className="p-10 text-center text-muted">Cargando…</p>;
    case "error":
      return (
        <div className="p-10 text-center">
          <p className="text-ink">No se pudo cargar la caja.</p>
          <p className="mt-1 text-sm text-muted">{pantalla.mensaje}</p>
          <button onClick={reintentar} className="mt-4 bg-ink px-5 py-2 text-sm uppercase tracking-wider text-cream">Reintentar</button>
        </div>
      );
    case "elegir-caja":
      return <PosRegisterPicker registers={pantalla.cajas} />;
    case "abrir-turno":
      return <PosOpen register={pantalla.caja} />;
    case "venta":
      return (
        <PosSale
          session={{ id: pantalla.turno }}
          products={pantalla.productos}
          categories={pantalla.categorias}
          shiftHours={pantalla.horas}
        />
      );
  }
}
