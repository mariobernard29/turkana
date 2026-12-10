// La app: entrar → elegir caja (una vez) → abrir turno → cobrar. Es lo que en
// la web arman app/pos/layout.tsx y app/pos/page.tsx en el servidor; aquí lo
// hace la ventana con la sesión de la cajera, con la misma carga
// (@turkana/core/pos-pantalla) y los mismos componentes (@turkana/pos-ui).
import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Clock, LogOut } from "lucide-react";
import { PosBootstrap } from "@turkana/pos-ui/pos-bootstrap";
import { PosRegisterPicker } from "@turkana/pos-ui/pos-register-picker";
import { PosOpen } from "@turkana/pos-ui/pos-open";
import { PosSale } from "@turkana/pos-ui/pos-sale";
import { AttendanceKiosk } from "@turkana/pos-ui/attendance-kiosk";
import {
  horasDeTurnoLargo, loadPickerRegisters, loadPos, loadRegister,
  type PickerRegister, type PosProduct,
} from "@turkana/core/pos-pantalla";
import { db } from "./supabase";
import { cargarCaja } from "./plataforma";
import { alNavegar, alRefrescar, navegar, type Vista } from "./eventos";
import { Login } from "./login";

type Pantalla =
  | { tipo: "cargando" }
  | { tipo: "error"; mensaje: string }
  | { tipo: "elegir-caja"; cajas: PickerRegister[] }
  | { tipo: "abrir-turno"; caja: { id: string; name: string } }
  | {
      tipo: "venta"; caja: { id: string; name: string }; turno: string;
      productos: PosProduct[]; categorias: { id: string; name: string }[]; horas: number | null;
    };

export function App() {
  const [sesion, setSesion] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    void db.auth.getSession().then(({ data }) => setSesion(data.session));
    const { data } = db.auth.onAuthStateChange((_e, s) => setSesion(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (sesion === undefined) return <div className="h-screen bg-[#e6e2da]" />;
  if (!sesion) return <Login />;
  return <Caja userId={sesion.user.id} />;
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
      const caja = await loadRegister(db, await cargarCaja());
      if (!caja) { setPantalla({ tipo: "elegir-caja", cajas: await loadPickerRegisters(db) }); return; }
      const { session, products, categories } = await loadPos(db, caja.id);
      if (!session) { setPantalla({ tipo: "abrir-turno", caja }); return; }
      setPantalla({
        tipo: "venta", caja, turno: session.id, productos: products, categorias: categories,
        horas: await horasDeTurnoLargo(db, session.opened_at),
      });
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
    return () => { a(); b(); };
  }, [cargar]);

  useEffect(() => {
    void db.from("profiles").select("full_name").eq("id", userId).maybeSingle()
      .then(({ data }) => setNombre((data as { full_name: string } | null)?.full_name ?? ""));
  }, [userId]);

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
