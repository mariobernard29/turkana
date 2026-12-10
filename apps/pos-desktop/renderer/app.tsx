// La app: entrar → elegir caja (una vez) → abrir turno → cobrar. Es lo que en
// la web arman app/pos/layout.tsx y app/pos/page.tsx en el servidor; aquí lo
// hace la ventana con la sesión de la cajera, con la misma carga
// (@turkana/core/pos-pantalla) y los mismos componentes (@turkana/pos-ui).
import { useCallback, useEffect, useRef, useState } from "react";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { Clock, LogOut, WifiOff } from "lucide-react";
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
import { alNavegar, alRefrescar, navegar, type Vista } from "./eventos";
import { Login } from "./login";
import { iniciarColaImpresion } from "./cola-impresion";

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

  useEffect(() => {
    const revisar = async () => {
      const { data, error } = await db.auth.getSession();
      if (data.session) { setUsuario(data.session.user.id); return; }
      // Sin internet y con el token vencido, supabase-js no puede renovarlo y
      // contesta "sin sesión", pero la deja guardada. Sacar a la cajera a la
      // pantalla de entrada justo cuando no hay red la dejaría sin cobrar: se
      // sigue con la sesión guardada y se renueva al volver la conexión.
      if (error && isAuthRetryableFetchError(error)) { setUsuario(await sesionGuardada()); return; }
      setUsuario(null);
    };
    void revisar();
    const { data } = db.auth.onAuthStateChange((evento, s) => {
      if (s) setUsuario(s.user.id);
      else if (evento === "SIGNED_OUT") setUsuario(null);
    });
    const alVolver = () => void revisar();
    window.addEventListener("online", alVolver);
    return () => { data.subscription.unsubscribe(); window.removeEventListener("online", alVolver); };
  }, []);

  if (usuario === undefined) return <div className="h-screen bg-[#e6e2da]" />;
  if (!usuario) return <Login />;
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
  const [vista, setVista] = useState<Vista>("pos");
  const [nombre, setNombre] = useState("");
  const cargando = useRef(false);

  const cargar = useCallback(async () => {
    if (cargando.current) return;
    cargando.current = true;
    try {
      const idCaja = await cargarCaja();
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
      if (!caja) { setPantalla({ tipo: "elegir-caja", cajas: await loadPickerRegisters(db) }); return; }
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
    const b = alNavegar(setVista);
    const alVolver = () => void cargar();
    window.addEventListener("online", alVolver);
    return () => { a(); b(); window.removeEventListener("online", alVolver); };
  }, [cargar]);

  useEffect(() => {
    const clave = `perfil:${userId}`;
    void window.turkana.local.leer(clave).then((g) => { if (g) setNombre(g.valor as string); });
    void db.from("profiles").select("full_name").eq("id", userId).maybeSingle().then(({ data }) => {
      const n = (data as { full_name: string } | null)?.full_name;
      if (n) { setNombre(n); void window.turkana.local.guardar(clave, n); }
    });
  }, [userId]);

  // La cola de impresión del iPad y la web se vacía mientras haya caja elegida.
  const idCaja = pantalla.tipo === "venta" || pantalla.tipo === "abrir-turno" ? pantalla.caja.id : null;
  useEffect(() => (idCaja ? iniciarColaImpresion() : undefined), [idCaja]);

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
          <button onClick={() => navegar("asistencia")} className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-cream/60 transition-colors hover:text-cream">
            <Clock className="h-4 w-4" strokeWidth={1.5} /> Asistencia
          </button>
          <button onClick={() => void db.auth.signOut()} className="flex items-center gap-1.5 text-sm text-cream/60 transition-colors hover:text-cream">
            <LogOut className="h-4 w-4" strokeWidth={1.5} /> Salir
          </button>
        </div>
      </header>
      {pantalla.tipo === "venta" && pantalla.guardadaEl && (
        <div className="flex items-center justify-center gap-2 bg-amber-100 px-4 py-1.5 text-xs text-amber-900">
          <WifiOff className="h-3.5 w-3.5" strokeWidth={1.5} />
          Sin internet: catálogo y existencias del {new Date(pantalla.guardadaEl).toLocaleString("es-MX", { dateStyle: "short", timeStyle: "short" })}.
          Las ventas se guardan en esta PC y se suben solas al volver la conexión.
        </div>
      )}
      <div className="min-h-0 flex-1">
        {vista === "asistencia" ? <AttendanceKiosk /> : <Contenido pantalla={pantalla} reintentar={cargar} />}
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
