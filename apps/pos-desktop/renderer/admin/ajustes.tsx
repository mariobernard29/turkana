// Ajustes. Las tarjetas y los administradores de cajas, impresoras, negocio y
// contenido, usuarios y permisos son los del panel web; aquí sólo se cargan sus
// datos. Usuarios y permisos pasan por la Edge Function `staff-admin`. Correo y
// Ayuda están en ayuda.tsx.
import { ArrowLeft, Calculator, ChevronRight, ImageIcon, LifeBuoy, Mail, Printer, RefreshCw, ShieldCheck, Truck, Users } from "lucide-react";
import { isAdminRole, loadBusinessSettings, loadFeaturedCollectionContent, loadHomeContent, loadPrinters, loadRecentJobs, loadRegisters } from "@turkana/core/admin-ajustes";
import { useLiveRefresh } from "@turkana/pos-ui/plataforma";
import { RegistersManager } from "@/components/admin/registers-manager";
import { PrintersManager } from "@/components/admin/printers-manager";
import { BusinessSettingsForm } from "@/components/admin/business-settings";
import { ImageListManager } from "@/components/admin/image-list-manager";
import { CollectionManager } from "@/components/admin/collection-manager";
import { UsersManager } from "@/components/admin/users-manager";
import { RolePermissions } from "@/components/admin/role-permissions";
import { getRolesData, getStaffDirectory } from "../acciones/admin/ajustes/user-actions";
import { updateHeroImages } from "../acciones/admin/ajustes/content-actions";
import Link from "../shims/next-link";
import { db } from "../supabase";
import { Cargando, useDatos } from "./comun";

type Card = { href: string; title: string; desc: string; icon: typeof Truck; adminOnly: boolean };
const CARDS: Card[] = [
  { href: "/admin/ajustes/negocio", title: "Negocio", desc: "Envíos, límite de caja y alertas por correo.", icon: Truck, adminOnly: true },
  { href: "/admin/ajustes/contenido", title: "Contenido de inicio", desc: "Carrusel principal (hero) y colección destacada.", icon: ImageIcon, adminOnly: true },
  { href: "/admin/ajustes/cajas", title: "Cajas y equipos", desc: "Puntos de cobro y qué equipo es cada uno.", icon: Calculator, adminOnly: true },
  { href: "/admin/ajustes/impresoras", title: "Impresoras", desc: "Impresión de tickets y cola de impresión.", icon: Printer, adminOnly: true },
  { href: "/admin/ajustes/usuarios", title: "Usuarios", desc: "Personal, altas y roles.", icon: Users, adminOnly: true },
  { href: "/admin/ajustes/permisos", title: "Permisos", desc: "Qué puede hacer cada rol.", icon: ShieldCheck, adminOnly: true },
  { href: "/admin/ajustes/correo", title: "Correo", desc: "Prueba que los correos del sistema estén saliendo.", icon: Mail, adminOnly: false },
  { href: "/admin/ajustes/actualizaciones", title: "Actualizaciones", desc: "Versión instalada y cuándo se instala la siguiente.", icon: RefreshCw, adminOnly: false },
  // Visible para todo el personal: es a donde se va cuando algo falla.
  { href: "/admin/ajustes/ayuda", title: "Ayuda y soporte", desc: "Estado del sistema, qué hacer si algo falla, manual de uso (PDF) y teléfono de soporte.", icon: LifeBuoy, adminOnly: false },
];

function Volver() {
  return (
    <Link href="/admin/ajustes" className="inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink">
      <ArrowLeft className="h-4 w-4" /> Ajustes
    </Link>
  );
}

export function Encabezado({ titulo, desc }: { titulo: string; desc: string }) {
  return (
    <div>
      <Volver />
      <h1 className="mt-2 text-3xl text-ink">{titulo}</h1>
      <p className="mt-1 text-sm text-muted">{desc}</p>
    </div>
  );
}

function SoloAdmin({ que }: { que: string }) {
  return <p className="rounded-2xl border border-ink/10 bg-white p-6 text-sm text-muted shadow-sm">{que} solo pueden configurarlos los administradores.</p>;
}

export function Ajustes({ rol }: { rol: string | null }) {
  const isAdmin = isAdminRole(rol);
  const cards = CARDS.filter((c) => isAdmin || !c.adminOnly);
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl text-ink">Ajustes</h1>
        <p className="mt-1 text-sm text-muted">Configuración del sistema, contenido y personal.</p>
      </div>
      {!isAdmin && (
        <p className="rounded-2xl border border-ink/10 bg-white p-4 text-sm text-muted shadow-sm">
          La configuración del negocio, cajas, impresoras, usuarios, permisos y contenido está disponible solo para administradores.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(({ href, title, desc, icon: Icon }) => (
          <Link key={href} href={href} className="group flex items-start gap-4 rounded-2xl border border-ink/10 bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-gold hover:shadow-md">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gold/15 text-gold">
              <Icon className="h-5 w-5" strokeWidth={1.5} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <h2 className="text-base text-ink">{title}</h2>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-gold" />
              </div>
              <p className="mt-1 text-sm text-muted">{desc}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function AjustesCajas({ rol }: { rol: string | null }) {
  useLiveRefresh(["cash_registers", "cash_sessions", "devices"]);
  const admin = isAdminRole(rol);
  const { datos, error } = useDatos(() => (admin ? loadRegisters(db) : Promise.resolve([])), [admin]);
  return (
    <div className="space-y-6">
      <Encabezado titulo="Cajas y equipos" desc="Cada caja lleva su propio fondo, su propio cajón y su propio corte. Un equipo elige su caja la primera vez que entra al POS." />
      {!admin ? <SoloAdmin que="Las cajas" /> : !datos ? <Cargando error={error} /> : <RegistersManager registers={datos} />}
    </div>
  );
}

export function AjustesImpresoras({ rol }: { rol: string | null }) {
  useLiveRefresh(["printers", "print_jobs"]);
  const admin = isAdminRole(rol);
  const { datos, error } = useDatos(
    () => (admin ? Promise.all([loadPrinters(db), loadRecentJobs(db), loadRegisters(db)]) : Promise.resolve(null)),
    [admin],
  );
  return (
    <div className="space-y-6">
      <Encabezado titulo="Impresoras" desc="Los tickets salen sin el diálogo del navegador: esta app los manda directo a la impresora y vacía la cola de los demás equipos." />
      {!admin ? <SoloAdmin que="Las impresoras" /> : !datos ? <Cargando error={error} /> : (
        <PrintersManager printers={datos[0]} jobs={datos[1]} registers={datos[2].map((r) => ({ id: r.id, name: r.name }))} />
      )}
    </div>
  );
}

export function AjustesNegocio({ rol }: { rol: string | null }) {
  const admin = isAdminRole(rol);
  const { datos, error } = useDatos(() => (admin ? loadBusinessSettings(db) : Promise.resolve(null)), [admin]);
  return (
    <div className="space-y-6">
      <Encabezado titulo="Parámetros del negocio" desc="Envíos, límite de caja y alertas por correo." />
      {!admin ? <SoloAdmin que="Estos parámetros" /> : !datos ? <Cargando error={error} /> : <BusinessSettingsForm initial={datos} />}
    </div>
  );
}

export function AjustesContenido({ rol }: { rol: string | null }) {
  const admin = isAdminRole(rol);
  const { datos, error } = useDatos(
    () => (admin ? Promise.all([loadHomeContent(db), loadFeaturedCollectionContent(db)]) : Promise.resolve(null)),
    [admin],
  );
  return (
    <div className="space-y-6">
      <Encabezado titulo="Contenido de inicio" desc="Administra el carrusel principal (hero) y la colección destacada de la página de inicio." />
      {!admin ? <SoloAdmin que="El contenido y sus imágenes" /> : !datos ? <Cargando error={error} /> : (
        <>
          <ImageListManager
            title="Carrusel principal (hero)"
            help="Imágenes grandes del inicio. Tamaño recomendado 1600 × 1200 px (4:3), JPG, menos de 400 KB. Deja el sujeto al centro (se recorta según la pantalla). Si no subes ninguna, se usan las imágenes por defecto."
            folder="hero"
            initialPaths={datos[0].heroPaths}
            save={updateHeroImages}
          />
          <CollectionManager initial={datos[1]} />
        </>
      )}
    </div>
  );
}

export function AjustesUsuarios({ rol }: { rol: string | null }) {
  const admin = isAdminRole(rol);
  const { datos, error } = useDatos(
    () => (admin ? Promise.all([getStaffDirectory(), getRolesData()]) : Promise.resolve(null)),
    [admin],
  );
  return (
    <div className="space-y-6">
      <Encabezado titulo="Usuarios del sistema" desc="Crea, activa y asigna roles al personal. El número de empleado es con lo que entran al POS, en lugar del correo." />
      {!admin ? <SoloAdmin que="Los usuarios" /> : !datos ? <Cargando error={error} /> : (
        <UsersManager users={datos[0].active} archived={datos[0].archived} roles={datos[1].roles} canEditUsers={rol === "super_admin"} />
      )}
    </div>
  );
}

export function AjustesPermisos({ rol }: { rol: string | null }) {
  const admin = isAdminRole(rol);
  const { datos, error } = useDatos(() => (admin ? getRolesData() : Promise.resolve(null)), [admin]);
  return (
    <div className="space-y-6">
      <Encabezado titulo="Permisos por rol" desc="Define qué puede hacer cada rol del sistema." />
      {!admin ? <SoloAdmin que="Los permisos" /> : !datos ? <Cargando error={error} /> : <RolePermissions data={datos} />}
    </div>
  );
}
