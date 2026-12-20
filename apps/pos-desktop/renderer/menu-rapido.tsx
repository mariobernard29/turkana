// Accesos rápidos en la barra de arriba: Caja, Impresora, Ventas, Reportes y
// Catálogo, cada uno un menú desplegable, y las teclas F para lo de todos los
// días. Nada aquí hace el trabajo: abre la ventana que ya existe en la pantalla
// de venta (pedirAccionCaja), le pide a la barra de impresión que reimprima
// (pedirAccionImpresora) o navega a la pantalla del admin con el filtro puesto.
import { useEffect, useRef, useState, type ComponentType } from "react";
import { BarChart3, ChevronDown, Gem, Printer, ShoppingBag, Wallet } from "lucide-react";
import { businessDayKey } from "@turkana/core/dates";
import { ACCIONES_CON_RED, pedirAccionCaja, type AccionCaja } from "@turkana/pos-ui/acciones-caja";
import { useOnline } from "@turkana/pos-ui/use-online";
import { navegar } from "./eventos";
import { pedirAccionImpresora, type AccionImpresora } from "./barra-impresion";

type Opcion = {
  label: string;
  tecla?: string;
  hacer: () => void;
  /** Por qué no se puede ahora; sin esto, la opción está disponible. */
  bloqueo?: string | null;
};
type Grupo = { label: string; icon: ComponentType<{ className?: string; strokeWidth?: number }>; opciones: (Opcion | "—")[] };

const SIN_TURNO = "Abre el turno de la caja primero.";
const SIN_RED = "Necesita internet.";

export function MenuRapido({ turnoAbierto }: { turnoAbierto: boolean }) {
  const online = useOnline();
  const [abierto, setAbierto] = useState<string | null>(null);
  const raiz = useRef<HTMLDivElement>(null);

  const caja = (accion: AccionCaja) => ({
    hacer: () => { navegar("/pos"); pedirAccionCaja(accion); },
    bloqueo: !turnoAbierto ? SIN_TURNO : ACCIONES_CON_RED.has(accion) && !online ? SIN_RED : null,
  });
  const impresora = (a: AccionImpresora) => ({ hacer: () => pedirAccionImpresora(a) });
  const ir = (ruta: string | (() => string)) => ({
    hacer: () => navegar(typeof ruta === "string" ? ruta : ruta()),
    bloqueo: online ? null : SIN_RED,
  });
  const hoy = () => businessDayKey();

  const grupos: Grupo[] = [
    {
      label: "Caja", icon: Wallet, opciones: [
        { label: "Ir a cobrar", tecla: "F1", hacer: () => navegar("/pos") },
        { label: "Calculadora de pago", tecla: "F2", ...caja("calculadora") },
        "—",
        { label: "Gasto o ingreso de efectivo", tecla: "F3", ...caja("gasto") },
        { label: "Resguardo / precorte", tecla: "F4", ...caja("caja") },
        { label: "Apartados y crédito", tecla: "F6", ...caja("cuentas") },
        { label: "Cambios y devoluciones", tecla: "F7", ...caja("cambios") },
        { label: "Descuento a la venta", ...caja("descuento") },
        { label: "Agregar servicio", ...caja("servicio") },
        "—",
        { label: "Corte de caja", tecla: "F8", ...caja("corte") },
      ],
    },
    {
      label: "Impresora", icon: Printer, opciones: [
        { label: "Reimprimir último ticket", tecla: "F9", ...impresora("ultimo") },
        { label: "Reimprimir una venta por folio…", tecla: "Mayús+F9", ...impresora("venta") },
        { label: "Página de prueba", ...impresora("prueba") },
        "—",
        { label: "Configurar impresoras", ...ir("/admin/ajustes/impresoras") },
      ],
    },
    {
      label: "Ventas", icon: ShoppingBag, opciones: [
        { label: "Ventas de hoy", ...ir(() => `/admin/ventas?desde=${hoy()}&hasta=${hoy()}`) },
        { label: "Ventas de mostrador de hoy", ...ir(() => `/admin/ventas?canal=pos&desde=${hoy()}&hasta=${hoy()}`) },
        { label: "Pedidos en línea", ...ir("/admin/ventas?canal=ecommerce") },
        { label: "Todas las ventas", ...ir("/admin/ventas") },
        "—",
        { label: "Apartados", ...ir("/admin/clientes/apartados") },
        { label: "Créditos (fiado)", ...ir("/admin/clientes/creditos") },
        { label: "Clientes", ...ir("/admin/clientes") },
      ],
    },
    {
      label: "Reportes", icon: BarChart3, opciones: [
        { label: "Reporte de hoy", ...ir("/admin/reportes?range=day") },
        { label: "Últimos 7 días", ...ir("/admin/reportes?range=week") },
        { label: "Último mes", ...ir("/admin/reportes?range=month") },
        "—",
        { label: "Piezas vendidas", ...ir("/admin/reportes/piezas") },
        { label: "Cortes de caja", ...ir("/admin/reportes/cortes") },
        { label: "Movimientos de caja", ...ir("/admin/reportes/movimientos") },
      ],
    },
    {
      label: "Catálogo", icon: Gem, opciones: [
        { label: "Productos", ...ir("/admin/productos") },
        { label: "Nuevo producto", ...ir("/admin/productos/nuevo") },
        { label: "Inventario", ...ir("/admin/inventario") },
        "—",
        { label: "Perforaciones", ...ir("/admin/perforaciones") },
        { label: "Nueva perforación", ...ir("/admin/perforaciones/nueva") },
      ],
    },
  ];

  // Las teclas F, con las mismas reglas que el menú. F5, F10, F11 y F12 se
  // dejan en paz: Windows y Electron ya las usan.
  const porTecla = useRef(new Map<string, Opcion>());
  porTecla.current = new Map(
    grupos.flatMap((g) => g.opciones).filter((o): o is Opcion => o !== "—" && !!o.tecla).map((o) => [o.tecla!, o]),
  );
  const [avisoTecla, setAvisoTecla] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (!/^F\d+$/.test(e.key) || e.ctrlKey || e.altKey || e.metaKey) return;
      const o = porTecla.current.get(e.shiftKey ? `Mayús+${e.key}` : e.key);
      if (!o) return;
      e.preventDefault();
      setAbierto(null);
      if (o.bloqueo) {
        setAvisoTecla(`${o.label}: ${o.bloqueo}`);
        clearTimeout(t);
        t = setTimeout(() => setAvisoTecla(null), 4000);
        return;
      }
      o.hacer();
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); clearTimeout(t); };
  }, []);

  // Cerrar el menú al hacer clic fuera o con Esc.
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => { if (!raiz.current?.contains(e.target as Node)) setAbierto(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierto(null); };
    window.addEventListener("mousedown", fuera);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", fuera); window.removeEventListener("keydown", esc); };
  }, [abierto]);

  return (
    <div ref={raiz} className="relative flex items-center gap-1">
      {grupos.map(({ label, icon: Icon, opciones }) => (
        <div key={label} className="relative">
          <button
            onClick={() => setAbierto((a) => (a === label ? null : label))}
            onMouseEnter={() => setAbierto((a) => (a && a !== label ? label : a))}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs uppercase tracking-wider transition-colors ${abierto === label ? "bg-cream/10 text-gold" : "text-cream/70 hover:text-cream"}`}
          >
            <Icon className="h-4 w-4" strokeWidth={1.5} /> {label}
            <ChevronDown className="h-3 w-3 opacity-60" strokeWidth={1.5} />
          </button>
          {abierto === label && (
            <div className="absolute left-0 top-full z-50 mt-1 min-w-64 border border-ink/10 bg-white py-1 text-ink shadow-xl">
              {opciones.map((o, i) =>
                o === "—" ? <div key={i} className="my-1 h-px bg-ink/10" /> : (
                  <button
                    key={o.label}
                    disabled={!!o.bloqueo}
                    title={o.bloqueo ?? undefined}
                    onClick={() => { setAbierto(null); o.hacer(); }}
                    className="flex w-full items-center justify-between gap-6 px-4 py-2 text-left text-sm transition-colors hover:bg-sand disabled:cursor-not-allowed disabled:text-ink/35 disabled:hover:bg-transparent"
                  >
                    <span>{o.label}</span>
                    {o.tecla && <kbd className="font-sans text-[10px] tracking-wider text-muted">{o.tecla}</kbd>}
                  </button>
                ),
              )}
            </div>
          )}
        </div>
      ))}
      {avisoTecla && (
        <span className="absolute right-0 top-full z-50 mt-1 whitespace-nowrap bg-amber-100 px-3 py-1.5 text-xs text-amber-900 shadow">{avisoTecla}</span>
      )}
    </div>
  );
}
