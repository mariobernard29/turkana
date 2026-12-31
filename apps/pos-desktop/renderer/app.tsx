// La app: entrar → elegir caja (una vez) → abrir turno → cobrar. Es lo que en
// la web arman app/pos/layout.tsx y app/pos/page.tsx en el servidor; aquí lo
// hace la ventana con la sesión de la cajera, con la misma carga
// (@turkana/core/pos-pantalla) y los mismos componentes (@turkana/pos-ui).
import { useCallback, useEffect, useRef, useState } from "react";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { Clock, LayoutDashboard, LogOut, WifiOff } from "lucide-react";
import { PosBootstrap } from "@turkana/pos-ui/pos-bootstrap";
import { PosRegisterPicker } from "@turkana/pos-ui/pos-register-picker";
import { PosOpen } from "@turkana/pos-ui/pos-open";
import { PosSale } from "@turkana/pos-ui/pos-sale";
import { AttendanceKiosk } from "@turkana/pos-ui/attendance-kiosk";
import {
  horasDeTurnoLargo, loadPickerRegisters, loadPos, loadRegister,
  type PickerRegister, type PosProduct,
} from "@turkana/core/pos-pantalla";
import { db, sesionGuardada } from "./supabase";
import { cargarCaja } from "./plataforma";
import { alNavegar, alRefrescar, navegar } from "./eventos";
import { BarraImpresion } from "./barra-impresion";
import { AvisoActualizacion } from "./actualizacion";
import { MenuRapido } from "./menu-rapido";
import { Admin } from "./admin/admin";
import { ponerPersonal } from "./personal";
import { fijarRutaActual } from "./shims/next-navigation";
import { Login } from "./login";
import { Cargador, CargadorSeccion } from "./cargador";
import { iniciarColaImpresion } from "./cola-impresion";
import { AVISO_SIN_ROL, rolDelToken } from "@turkana/core/token-rol";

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

export function App() {
  // undefined = todavía no se sabe; null = hay que entrar.
  const [usuario, setUsuario] = useState<string | null | undefined>(undefined);
  const [sinRol, setSinRol] = useState(false);

  useEffect(() => {
    const revisar = async () => {
      const { data, error } = await db.auth.getSession();
      if (data.session) {
        setSinRol(!rolDelToken(data.session.access_token));
        setUsuario(data.session.user.id);
        return;
      }
      // Sin internet y con el token vencido, supabase-js no puede renovarlo y
      // contesta "sin sesión", pero la deja guardada. Sacar a la cajera a la
      // pantalla de entrada justo cuando no hay red la dejaría sin cobrar: se
      // sigue con la sesión guardada y se renueva al volver la conexión.
      if (error && isAuthRetryableFetchError(error)) { setUsuario(await sesionGuardada()); return; }
      setUsuario(null);
    };
    // Si algo truena al revisar, a la entrada: nunca quedarse en la carga.
    revisar().catch((e) => { console.warn("[sesión]", e); setUsuario(null); });
    const { data } = db.auth.onAuthStateChange((evento, s) => {
      if (s) { setSinRol(!rolDelToken(s.access_token)); setUsuario(s.user.id); }
      else if (evento === "SIGNED_OUT") setUsuario(null);
    });
    const alVolver = () => void revisar();
    window.addEventListener("online", alVolver);
    return () => { data.subscription.unsubscribe(); window.removeEventListener("online", alVolver); };
  }, []);

  if (usuario === undefined) return <Cargador pasos={[{ texto: "Revisando la sesión", listo: false }]} />;
  if (!usuario) return <Login />;
  if (sinRol) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-[#e6e2da] p-10 text-center">
        <p className="max-w-lg text-ink">{AVISO_SIN_ROL}</p>
        <button onClick={() => void db.auth.signOut()} className="bg-ink px-5 py-2 text-sm uppercase tracking-wider text-cream">Salir</button>
      </div>
    );
  }
  return <Caja userId={usuario} />;
}

// ¿Hay internet de verdad? navigator.onLine sólo dice si hay red local: con el
// módem sin salida sigue en true. Una consulta mínima lo confirma.
async function hayConexion(): Promise<boolean> {
  if (!navigator.onLine) return false;
  const { error } = await db.from("cash_registers").select("id").limit(1);
  return !error || !!error.code; // un error con código es de la base, no de la red
}

function Caja({ userId }: { userId: string }) {
  const [pantalla, setPantalla] = useState<Pantalla>({ tipo: "cargando" });
  // La pantalla, con las mismas rutas de la web: /pos, /pos/asistencia, /admin/…
  const [ruta, setRuta] = useState("/pos");
  const [nombre, setNombre] = useState("");
  const [rol, setRol] = useState<string | null>(null);
  const cargando = useRef(false);
  // La caja de este equipo, en cuanto se sabe: con ella arranca la impresión,
  // sin esperar a que cargue el catálogo.
  const [idCaja, setIdCaja] = useState<string | null>(null);
  const [impresionLista, setImpresionLista] = useState(false);

  const cargar = useCallback(async () => {
    if (cargando.current) return;
    cargando.current = true;
    try {
      const idCaja = await cargarCaja();
      setIdCaja(idCaja);
      if (!idCaja) setImpresionLista(true); // sin caja elegida no hay qué arrancar
      if (!(await hayConexion())) {
        // Sin internet: lo último que se cargó de esta caja. El turno puede
        // haberse cerrado desde otro equipo; no importa, la venta en cola cae
        // al turno abierto de la misma caja cuando se sincroniza.
        const guardada = idCaja ? await window.turkana.local.leer(`pantalla:${idCaja}`) : null;
        if (guardada) {
          setPantalla({ tipo: "venta", guardadaEl: guardada.guardado, ...(guardada.valor as Venta) });
        } else {
          setPantalla({ tipo: "error", mensaje: "No hay internet y esta caja todavía no tiene datos guardados para trabajar sin conexión." });
        }
        return;
      }
      const caja = await loadRegister(db, idCaja);
      if (!caja) { setIdCaja(null); setPantalla({ tipo: "elegir-caja", cajas: await loadPickerRegisters(db) }); return; }
      const { session, products, categories } = await loadPos(db, caja.id);
      if (!session) { setPantalla({ tipo: "abrir-turno", caja }); return; }
      const venta: Venta = {
        caja, turno: session.id, productos: products, categorias: categories,
        horas: await horasDeTurnoLargo(db, session.opened_at),
      };
      setPantalla({ tipo: "venta", guardadaEl: null, ...venta });
      void window.turkana.local.guardar(`pantalla:${caja.id}`, venta);
    } catch (e) {
      setPantalla({ tipo: "error", mensaje: e instanceof Error ? e.message : String(e) });
    } finally {
      cargando.current = false;
    }
  }, []);

  useEffect(() => {
    void cargar();
    const a = alRefrescar(() => void cargar());
    const b = alNavegar((r) => { fijarRutaActual(r); setRuta(r); });
    const alVolver = () => void cargar();
    window.addEventListener("online", alVolver);
    return () => { a(); b(); window.removeEventListener("online", alVolver); };
  }, [cargar]);

  useEffect(() => {
    ponerPersonal({ id: userId, role: null }); // el rol llega en cuanto se lee el perfil
    const clave = `perfil:${userId}`;
    type Perfil = { nombre: string; rol: string | null };
    void window.turkana.local.leer(clave).then((g) => {
      const p = g?.valor as Perfil | string | undefined;
      if (typeof p === "string") setNombre(p);
      else if (p) { setNombre(p.nombre); setRol(p.rol); ponerPersonal({ id: userId, role: p.rol, nombre: p.nombre }); }
    });
    void db.from("profiles").select("full_name, roles(key)").eq("id", userId).maybeSingle().then(({ data }) => {
      const d = data as { full_name: string; roles: { key: string } | { key: string }[] | null } | null;
      if (!d) return;
      const r = Array.isArray(d.roles) ? d.roles[0]?.key : d.roles?.key;
      const perfil: Perfil = { nombre: d.full_name, rol: r ?? null };
      setNombre(perfil.nombre);
      setRol(perfil.rol);
      ponerPersonal({ id: userId, role: perfil.rol, nombre: perfil.nombre });
      void window.turkana.local.guardar(clave, perfil);
    });
  }, [userId]);

  // La cola de impresión del iPad y la web se vacía mientras haya caja elegida.
  useEffect(() => (idCaja ? iniciarColaImpresion(() => setImpresionLista(true)) : undefined), [idCaja]);
  // La impresión no puede detener la entrada: si tarda, sigue arrancando atrás.
  useEffect(() => {
    const t = setTimeout(() => setImpresionLista(true), 5000);
    return () => clearTimeout(t);
  }, []);
  // La pantalla de carga sale una sola vez, al abrir o al entrar.
  const cajaLista = pantalla.tipo !== "cargando";
  const [abierta, setAbierta] = useState(false);
  useEffect(() => { if (cajaLista && impresionLista) setAbierta(true); }, [cajaLista, impresionLista]);

  const nombreCaja = pantalla.tipo === "venta" || pantalla.tipo === "abrir-turno" ? pantalla.caja.name : null;

  if (!abierta) {
    return (
      <Cargador pasos={[
        { texto: "Sesión", listo: true },
        { texto: "Arrancando la impresión de tickets", listo: impresionLista },
        { texto: "Cargando la caja y el catálogo", listo: cajaLista },
      ]} />
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[#e6e2da]">
      <header className="flex items-center justify-between bg-ink px-5 py-3 text-cream">
        <div className="flex items-center gap-6">
          <button onClick={() => navegar("/pos")} className="flex flex-col text-left leading-none" title="Ir a cobrar (F1)">
            <span className="font-serif text-xl tracking-wide text-white">TURKANA</span>
            <span className="mt-0.5 text-[10px] uppercase tracking-[0.3em] text-gold">{nombreCaja ?? "POS"}</span>
          </button>
          <MenuRapido turnoAbierto={pantalla.tipo === "venta"} />
        </div>
        <div className="flex items-center gap-4">
          <PosBootstrap />
          <span className="text-sm text-cream/70">{nombre}</span>
          {[
            { href: "/admin", label: "Admin", icon: LayoutDashboard, activo: ruta.startsWith("/admin") },
            { href: "/pos/asistencia", label: "Asistencia", icon: Clock, activo: ruta.startsWith("/pos/asistencia") },
          ].map(({ href, label, icon: Icon, activo }) => (
            <button key={href} onClick={() => navegar(href)} className={`flex items-center gap-1.5 text-xs uppercase tracking-wider transition-colors ${activo ? "text-gold" : "text-cream/60 hover:text-cream"}`}>
              <Icon className="h-4 w-4" strokeWidth={1.5} /> {label}
            </button>
          ))}
          <button onClick={() => void db.auth.signOut()} className="flex items-center gap-1.5 text-sm text-cream/60 transition-colors hover:text-cream">
            <LogOut className="h-4 w-4" strokeWidth={1.5} /> Salir
          </button>
        </div>
      </header>
      <BarraImpresion />
      <AvisoActualizacion />
      {pantalla.tipo === "venta" && pantalla.guardadaEl && (
        <div className="flex items-center justify-center gap-2 bg-amber-100 px-4 py-1.5 text-xs text-amber-900">
          <WifiOff className="h-3.5 w-3.5" strokeWidth={1.5} />
          Sin internet: catálogo y existencias del {new Date(pantalla.guardadaEl).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}.
          Las ventas se guardan en esta PC y se suben solas al volver la conexión.
        </div>
      )}
      <div className="min-h-0 flex-1">
        {ruta.startsWith("/admin") ? <Admin ruta={ruta} rol={rol} />
          : ruta.startsWith("/pos/asistencia") ? <AttendanceKiosk />
          : <Contenido pantalla={pantalla} reintentar={cargar} />}
      </div>
    </div>
  );
}

function Contenido({ pantalla, reintentar }: { pantalla: Pantalla; reintentar: () => void }) {
  switch (pantalla.tipo) {
    case "cargando":
      return <CargadorSeccion />;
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
