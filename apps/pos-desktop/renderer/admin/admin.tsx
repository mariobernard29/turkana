// El panel admin dentro de la caja de escritorio (F6). Mismas rutas que la web
// (/admin/…): las pantallas que ya están aquí se pintan en la app, y las demás
// se abren en el navegador mientras se pasan.
import { BarChart3, Clock, Ear, Gem, LayoutDashboard, Package, Settings, ShoppingBag, Ticket, Users, Wallet } from "lucide-react";
import { cn } from "@turkana/core/utils";
import { navegar, partirRuta } from "../eventos";
import { TodaviaEnLaWeb } from "./comun";
import { Dashboard } from "./dashboard";
import { Venta, Ventas } from "./ventas";
import { Inventario, ProductoEditar, ProductoNuevo, Productos } from "./catalogo";
import { Apartados, Cliente, Clientes, Creditos } from "./clientes";
import { Perforacion, PerforacionNueva, Perforaciones } from "./perforaciones";
import { Rewards } from "./rewards";
import { Cortes, Movimientos, Piezas, Reportes } from "./reportes";
import { Asistencia } from "./asistencia";
import { AjustesActualizaciones, AjustesAyuda, AjustesCorreo } from "./ayuda";
import { Ajustes, AjustesCajas, AjustesContenido, AjustesImpresoras, AjustesNegocio, AjustesPermisos, AjustesUsuarios } from "./ajustes";

const NAV = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/productos", label: "Productos", icon: Gem },
  { href: "/admin/inventario", label: "Inventario", icon: Package },
  { href: "/admin/ventas", label: "Ventas", icon: ShoppingBag },
  { href: "/admin/clientes", label: "Clientes", icon: Users },
  { href: "/admin/perforaciones", label: "Perforaciones", icon: Ear },
  { href: "/admin/rewards", label: "Rewards", icon: Ticket },
  { href: "/pos", label: "Punto de venta", icon: Wallet },
  { href: "/admin/reportes", label: "Reportes", icon: BarChart3 },
  { href: "/admin/asistencia", label: "Asistencia", icon: Clock, superOnly: true },
  { href: "/admin/ajustes", label: "Ajustes", icon: Settings },
];

export function Admin({ ruta, rol }: { ruta: string; rol: string | null }) {
  const { camino, params } = partirRuta(ruta);
  const nav = NAV.filter((n) => !n.superOnly || rol === "super_admin");
  const item = nav.find((n) => n.href !== "/admin" && camino.startsWith(n.href));

  let contenido: React.ReactNode;
  const venta = camino.match(/^\/admin\/ventas\/([0-9a-f-]{36})$/);
  const producto = camino.match(/^\/admin\/productos\/([0-9a-f-]{36})$/);
  const cliente = camino.match(/^\/admin\/clientes\/([0-9a-f-]{36})$/);
  const perforacion = camino.match(/^\/admin\/perforaciones\/([0-9a-f-]{36})$/);
  if (camino === "/admin") contenido = <Dashboard />;
  else if (camino === "/admin/ventas") contenido = <Ventas params={params} />;
  else if (venta) contenido = <Venta id={venta[1]} rol={rol} />;
  else if (camino === "/admin/productos") contenido = <Productos params={params} />;
  else if (camino === "/admin/productos/nuevo") contenido = <ProductoNuevo />;
  else if (producto) contenido = <ProductoEditar id={producto[1]} />;
  else if (camino === "/admin/inventario") contenido = <Inventario />;
  else if (camino === "/admin/clientes") contenido = <Clientes params={params} />;
  else if (camino === "/admin/clientes/apartados") contenido = <Apartados />;
  else if (camino === "/admin/clientes/creditos") contenido = <Creditos />;
  else if (cliente) contenido = <Cliente id={cliente[1]} />;
  else if (camino === "/admin/perforaciones") contenido = <Perforaciones params={params} />;
  else if (camino === "/admin/perforaciones/nueva") contenido = <PerforacionNueva />;
  else if (perforacion) contenido = <Perforacion id={perforacion[1]} />;
  else if (camino === "/admin/rewards") contenido = <Rewards />;
  else if (camino === "/admin/reportes") contenido = <Reportes params={params} />;
  else if (camino === "/admin/reportes/piezas") contenido = <Piezas params={params} />;
  else if (camino === "/admin/reportes/cortes") contenido = <Cortes params={params} />;
  else if (camino === "/admin/reportes/movimientos") contenido = <Movimientos params={params} />;
  else if (camino === "/admin/ajustes") contenido = <Ajustes rol={rol} />;
  else if (camino === "/admin/ajustes/cajas") contenido = <AjustesCajas rol={rol} />;
  else if (camino === "/admin/ajustes/impresoras") contenido = <AjustesImpresoras rol={rol} />;
  else if (camino === "/admin/ajustes/negocio") contenido = <AjustesNegocio rol={rol} />;
  else if (camino === "/admin/ajustes/contenido") contenido = <AjustesContenido rol={rol} />;
  else if (camino === "/admin/ajustes/usuarios") contenido = <AjustesUsuarios rol={rol} />;
  else if (camino === "/admin/ajustes/permisos") contenido = <AjustesPermisos rol={rol} />;
  else if (camino === "/admin/ajustes/correo") contenido = <AjustesCorreo />;
  else if (camino === "/admin/ajustes/ayuda") contenido = <AjustesAyuda />;
  else if (camino === "/admin/ajustes/actualizaciones") contenido = <AjustesActualizaciones />;
  else if (camino.startsWith("/admin/asistencia") && rol !== "super_admin") contenido = <p className="text-sm text-muted">Sólo el super admin ve la asistencia.</p>;
  else if (camino.startsWith("/admin/asistencia")) contenido = <Asistencia camino={camino} params={params} />;
  else contenido = <TodaviaEnLaWeb ruta={ruta} titulo={item?.label ?? "Admin"} />;

  return (
    <div className="flex h-full">
      <aside className="flex w-56 shrink-0 flex-col bg-ink px-3 py-6 text-cream">
        <p className="mb-4 px-3 text-[10px] uppercase tracking-[0.3em] text-gold">Admin</p>
        <nav className="flex flex-col gap-1">
          {nav.map(({ href, label, icon: Icon }) => {
            const activo = href === "/admin" ? camino === "/admin" : camino.startsWith(href);
            return (
              <button
                key={href}
                onClick={() => navegar(href)}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors",
                  activo ? "bg-gold/20 text-gold" : "text-cream/60 hover:bg-white/5 hover:text-cream",
                )}
              >
                <Icon className="h-4 w-4" strokeWidth={1.5} /> {label}
              </button>
            );
          })}
        </nav>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto p-8">{contenido}</main>
    </div>
  );
}
