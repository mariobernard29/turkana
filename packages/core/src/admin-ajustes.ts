// Ajustes del panel admin: parámetros del negocio, contenido de la tienda,
// cajas e impresoras. Lo comparten la web (llave de servicio) y la caja de
// escritorio (sesión del personal).
//
// Todo esto es sólo para administradores. La web lo comprobaba en el servidor;
// aquí se comprueba igual con `ctx.role`, y además la base lo hace cumplir donde
// tiene política propia (app_settings, desde la migración 0045). Usuarios,
// permisos y el correo de prueba siguen en la web: necesitan la llave de
// servicio (auth.admin, Resend).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { AdminCtx } from "./admin-catalogo";
import { buildReceipt, type ReceiptData } from "./escpos";
import { formatStore } from "./dates";

type DB = SupabaseClient<Database>;
type Res = { ok: boolean; error?: string };

export const ADMIN_ROLES = ["super_admin", "admin"];
export const isAdminRole = (role: string | null | undefined) => ADMIN_ROLES.includes(role ?? "");

/** El mensaje de la RLS no le dice nada a quien usa el panel. */
function amable(error: { code?: string; message: string }): string {
  if (error.code === "42501" || /row-level security/i.test(error.message)) {
    return "La base de datos no dejó guardar: hace falta aplicar la migración 0045 o entrar como administrador.";
  }
  return error.message;
}

// ── Parámetros del negocio (envíos / caja / alertas) ─────────────────────────
// Los correos de administración se guardan en una sola clave separados por coma,
// así se admiten varios destinatarios sin cambiar el esquema.
export function parseAlertEmails(value: string | null | undefined): string[] {
  return (value ?? "").split(",").map((e) => e.trim()).filter(Boolean);
}

const BIZ_KEYS = {
  freeThreshold: "free_shipping_threshold_cents",
  standard: "shipping_standard_cents",
  express: "shipping_express_cents",
  cashDrop: "cash_drop_threshold_cents",
  adminEmail: "admin_alert_email",
  lowStock: "low_stock_threshold",
  sessionMaxHours: "session_max_hours",
} as const;

const DESCRIPTIONS: Record<string, string> = {
  [BIZ_KEYS.freeThreshold]: "Envío gratis desde (centavos)",
  [BIZ_KEYS.standard]: "Envío estándar (centavos)",
  [BIZ_KEYS.express]: "Envío express (centavos)",
  [BIZ_KEYS.cashDrop]: "Límite de efectivo en caja (centavos)",
  [BIZ_KEYS.adminEmail]: "Correos de administración para alertas (separados por coma)",
  [BIZ_KEYS.lowStock]: "Umbral de inventario bajo (piezas)",
  [BIZ_KEYS.sessionMaxHours]: "Aviso de turno demasiado largo (horas)",
};

export type BusinessSettings = {
  freeThresholdCents: number; standardCents: number; expressCents: number; cashDropCents: number;
  // Dos destinatarios para las alertas; se guardan en una sola clave.
  adminEmail: string; adminEmail2: string;
  lowStockThreshold: number;
  // A partir de cuántas horas abierto se le avisa al POS y al panel que hay que
  // hacer el corte. Un turno se quedó abierto 31 horas por no tener este aviso.
  sessionMaxHours: number;
};

export async function loadBusinessSettings(db: DB): Promise<BusinessSettings> {
  const { data } = await db.from("app_settings").select("key, value").in("key", Object.values(BIZ_KEYS));
  const map = new Map(((data as unknown as { key: string; value: string }[]) ?? []).map((r) => [r.key, r.value]));
  const num = (k: string, d: number) => parseInt(map.get(k) ?? "", 10) || d;
  const emails = parseAlertEmails(map.get(BIZ_KEYS.adminEmail));
  return {
    freeThresholdCents: num(BIZ_KEYS.freeThreshold, 199900),
    standardCents: num(BIZ_KEYS.standard, 11000),
    expressCents: num(BIZ_KEYS.express, 15900),
    cashDropCents: num(BIZ_KEYS.cashDrop, 1000000),
    adminEmail: emails[0] ?? "",
    adminEmail2: emails[1] ?? "",
    lowStockThreshold: num(BIZ_KEYS.lowStock, 5),
    sessionMaxHours: num(BIZ_KEYS.sessionMaxHours, 12),
  };
}

export async function updateBusinessSettings(ctx: AdminCtx, input: BusinessSettings): Promise<Res> {
  if (!isAdminRole(ctx.role)) return { ok: false, error: "Solo administradores pueden cambiar estos parámetros" };

  const money: [string, number][] = [
    [BIZ_KEYS.freeThreshold, input.freeThresholdCents],
    [BIZ_KEYS.standard, input.standardCents],
    [BIZ_KEYS.express, input.expressCents],
    [BIZ_KEYS.cashDrop, input.cashDropCents],
  ];
  for (const [, v] of money) if (v < 0 || Number.isNaN(v)) return { ok: false, error: "Los montos no pueden ser negativos" };
  const alertEmails = [input.adminEmail, input.adminEmail2].map((e) => (e ?? "").trim()).filter(Boolean);
  for (const e of alertEmails) {
    if (!/^\S+@\S+\.\S+$/.test(e)) return { ok: false, error: `Correo de administración inválido: ${e}` };
  }
  if (alertEmails.length === 2 && alertEmails[0].toLowerCase() === alertEmails[1].toLowerCase()) {
    return { ok: false, error: "Los dos correos de administración son el mismo" };
  }

  const rows = [
    ...money.map(([k, v]) => ({ key: k, value: String(Math.round(v)), description: DESCRIPTIONS[k] })),
    { key: BIZ_KEYS.lowStock, value: String(Math.max(1, Math.round(input.lowStockThreshold || 5))), description: DESCRIPTIONS[BIZ_KEYS.lowStock] },
    { key: BIZ_KEYS.sessionMaxHours, value: String(Math.max(1, Math.round(input.sessionMaxHours || 12))), description: DESCRIPTIONS[BIZ_KEYS.sessionMaxHours] },
    { key: BIZ_KEYS.adminEmail, value: alertEmails.join(", "), description: DESCRIPTIONS[BIZ_KEYS.adminEmail] },
  ];
  const { error } = await ctx.db.from("app_settings").upsert(rows, { onConflict: "key" });
  return error ? { ok: false, error: amable(error) } : { ok: true };
}

// ── Contenido de la tienda (inicio) ──────────────────────────────────────────
export const HERO_KEY = "home_hero_images";
export const BANNER_KEY = "home_banner_slides";
export type BannerSlide = { path: string; link?: string | null };

const noAdmin = { ok: false, error: "Solo administradores pueden editar el contenido" } as const;

/** Los paths crudos para el panel (no las URLs absolutas). */
export async function loadHomeContent(db: DB): Promise<{ heroPaths: string[]; bannerSlides: BannerSlide[] }> {
  const { data } = await db.from("app_settings").select("key, value").in("key", [HERO_KEY, BANNER_KEY]);
  const map = new Map(((data as unknown as { key: string; value: string }[]) ?? []).map((r) => [r.key, r.value]));
  const parse = <T,>(raw: string | undefined, fallback: T): T => {
    if (!raw) return fallback;
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  };
  return { heroPaths: parse<string[]>(map.get(HERO_KEY), []), bannerSlides: parse<BannerSlide[]>(map.get(BANNER_KEY), []) };
}

export async function updateHeroImages(ctx: AdminCtx, paths: string[]): Promise<Res> {
  if (!isAdminRole(ctx.role)) return noAdmin;
  const clean = (paths ?? []).filter((p) => typeof p === "string" && p.trim());
  const { error } = await ctx.db.from("app_settings").upsert(
    { key: HERO_KEY, value: JSON.stringify(clean), description: "Imágenes del carrusel principal (bucket brand)" },
    { onConflict: "key" },
  );
  return error ? { ok: false, error: amable(error) } : { ok: true };
}

export async function updateBannerSlides(ctx: AdminCtx, slides: BannerSlide[]): Promise<Res> {
  if (!isAdminRole(ctx.role)) return noAdmin;
  const clean = (slides ?? [])
    .filter((s) => s?.path && typeof s.path === "string")
    .map((s) => ({ path: s.path, link: s.link?.trim() || null }));
  const { error } = await ctx.db.from("app_settings").upsert(
    { key: BANNER_KEY, value: JSON.stringify(clean), description: "Banners promocionales de la home (bucket brand)" },
    { onConflict: "key" },
  );
  return error ? { ok: false, error: amable(error) } : { ok: true };
}

export type CollectionContent = {
  id: string; slug: string; name: string;
  home_title: string | null; home_subtitle: string | null;
  home_image_url: string | null; hero_image_url: string | null;
};

// Colección destacada de la home (por ahora sólo la primera colección activa).
export async function loadFeaturedCollectionContent(db: DB): Promise<CollectionContent | null> {
  const { data } = await db
    .from("collections")
    .select("id, slug, name, home_title, home_subtitle, home_image_url, hero_image_url")
    .is("deleted_at", null)
    .order("position")
    .limit(1)
    .maybeSingle();
  return (data as unknown as CollectionContent | null) ?? null;
}

export type CollectionContentInput = {
  id: string; name: string; home_title: string; home_subtitle: string;
  home_image_url: string | null; hero_image_url: string | null;
};

/** Devuelve el slug de la colección, para que la web refresque su página. */
export async function updateFeaturedCollectionContent(ctx: AdminCtx, input: CollectionContentInput): Promise<Res & { slug?: string }> {
  if (!isAdminRole(ctx.role)) return noAdmin;
  if (!input.name?.trim()) return { ok: false, error: "El nombre es obligatorio" };
  const { data: current } = await ctx.db.from("collections").select("slug").eq("id", input.id).maybeSingle();
  const { error } = await ctx.db
    .from("collections")
    .update({
      name: input.name.trim(),
      home_title: input.home_title.trim() || null,
      home_subtitle: input.home_subtitle.trim() || null,
      home_image_url: input.home_image_url || null,
      hero_image_url: input.hero_image_url || null,
    })
    .eq("id", input.id);
  if (error) return { ok: false, error: amable(error) };
  return { ok: true, slug: (current as unknown as { slug: string } | null)?.slug };
}

// ── Cajas ────────────────────────────────────────────────────────────────────
const noAdminCaja = { ok: false, error: "Sólo los administradores pueden cambiar cajas e impresoras" } as const;

export type RegisterRow = {
  id: string;
  name: string;
  isActive: boolean;
  openTurn: { cashier: string; openedAt: string } | null;
  devices: { id: string; name: string; platform: string | null; lastSeenAt: string | null }[];
};

export async function loadRegisters(db: DB): Promise<RegisterRow[]> {
  const { data: regData } = await db.from("cash_registers").select("id, name, is_active").order("name");
  const registers = (regData as unknown as { id: string; name: string; is_active: boolean }[]) ?? [];
  if (!registers.length) return [];

  const { data: sessData } = await db.from("cash_sessions").select("register_id, cashier_id, opened_at").eq("status", "open");
  const sessions = (sessData as unknown as { register_id: string; cashier_id: string | null; opened_at: string }[]) ?? [];

  const cashierIds = [...new Set(sessions.map((s) => s.cashier_id).filter(Boolean) as string[])];
  const names = new Map<string, string>();
  if (cashierIds.length) {
    const { data: profs } = await db.from("profiles").select("id, full_name").in("id", cashierIds);
    for (const p of (profs as unknown as { id: string; full_name: string }[]) ?? []) names.set(p.id, p.full_name);
  }

  const { data: devData } = await db
    .from("devices").select("id, name, platform, register_id, last_seen_at").order("last_seen_at", { ascending: false });
  const devices = (devData as unknown as {
    id: string; name: string; platform: string | null; register_id: string | null; last_seen_at: string | null;
  }[]) ?? [];

  return registers.map((r) => {
    const turn = sessions.find((s) => s.register_id === r.id);
    return {
      id: r.id,
      name: r.name,
      isActive: r.is_active,
      openTurn: turn ? { cashier: turn.cashier_id ? names.get(turn.cashier_id) ?? "—" : "—", openedAt: turn.opened_at } : null,
      devices: devices
        .filter((d) => d.register_id === r.id)
        .map((d) => ({ id: d.id, name: d.name, platform: d.platform, lastSeenAt: d.last_seen_at })),
    };
  });
}

export async function saveRegister(ctx: AdminCtx, input: { id?: string; name: string; isActive: boolean }): Promise<Res> {
  if (!isAdminRole(ctx.role)) return noAdminCaja;
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Ponle nombre a la caja" };
  const { error } = input.id
    ? await ctx.db.from("cash_registers").update({ name, is_active: input.isActive }).eq("id", input.id)
    : await ctx.db.from("cash_registers").insert({ name, is_active: input.isActive });
  if (error) return { ok: false, error: error.code === "23505" ? "Ya hay una caja con ese nombre" : amable(error) };
  return { ok: true };
}

// No se borran cajas: sus cortes viejos apuntan a ellas. Se desactivan, y con eso
// dejan de ofrecerse a los equipos nuevos.
export async function deactivateRegister(ctx: AdminCtx, id: string): Promise<Res> {
  if (!isAdminRole(ctx.role)) return noAdminCaja;
  const { data } = await ctx.db.from("cash_sessions").select("id").eq("register_id", id).eq("status", "open").maybeSingle();
  if (data) return { ok: false, error: "Esa caja tiene un turno abierto. Ciérralo primero desde el POS." };
  const { error } = await ctx.db.from("cash_registers").update({ is_active: false }).eq("id", id);
  return error ? { ok: false, error: amable(error) } : { ok: true };
}

// ── Impresoras ───────────────────────────────────────────────────────────────
export type PrinterRow = {
  id: string; name: string; host: string; port: number; registerId: string | null;
  isDefault: boolean; isActive: boolean; lastSeenAt: string | null; online: boolean;
};

export type JobRow = {
  id: string; label: string | null; docType: string; status: string; attempts: number;
  error: string | null; createdAt: string; printedAt: string | null;
};

const HEARTBEAT_MS = 90_000;

export async function loadPrinters(db: DB): Promise<PrinterRow[]> {
  const { data } = await db.from("printers").select("id, name, host, port, register_id, is_default, is_active, last_seen_at").order("name");
  return ((data as unknown as {
    id: string; name: string; host: string; port: number; register_id: string | null;
    is_default: boolean; is_active: boolean; last_seen_at: string | null;
  }[]) ?? []).map((p) => ({
    id: p.id, name: p.name, host: p.host, port: p.port, registerId: p.register_id,
    isDefault: p.is_default, isActive: p.is_active, lastSeenAt: p.last_seen_at,
    online: !!p.last_seen_at && Date.now() - new Date(p.last_seen_at).getTime() < HEARTBEAT_MS,
  }));
}

export async function loadRecentJobs(db: DB, limit = 20): Promise<JobRow[]> {
  const { data } = await db
    .from("print_jobs").select("id, label, doc_type, status, attempts, error, created_at, printed_at")
    .order("created_at", { ascending: false }).limit(limit);
  return ((data as unknown as {
    id: string; label: string | null; doc_type: string; status: string;
    attempts: number; error: string | null; created_at: string; printed_at: string | null;
  }[]) ?? []).map((j) => ({
    id: j.id, label: j.label, docType: j.doc_type, status: j.status,
    attempts: j.attempts, error: j.error, createdAt: j.created_at, printedAt: j.printed_at,
  }));
}

export type PrinterInput = {
  id?: string; name: string; host: string; port: number;
  registerId: string | null; isDefault: boolean; isActive: boolean;
};

export async function savePrinter(ctx: AdminCtx, input: PrinterInput): Promise<Res> {
  if (!isAdminRole(ctx.role)) return noAdminCaja;
  const name = input.name.trim();
  const host = input.host.trim();
  if (!name) return { ok: false, error: "Ponle nombre a la impresora" };
  if (!host) return { ok: false, error: "Falta la dirección (IP) de la impresora" };
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) {
    return { ok: false, error: "El puerto no es válido (el de estas impresoras es 9100)" };
  }
  const row = { name, host, port: input.port, register_id: input.registerId, is_default: input.isDefault, is_active: input.isActive };
  const { data, error } = input.id
    ? await ctx.db.from("printers").update(row).eq("id", input.id).select("id").single()
    : await ctx.db.from("printers").insert(row).select("id").single();
  if (error || !data) return { ok: false, error: error ? amable(error) : "No se pudo guardar" };

  // Una sola predeterminada: si no, un ticket sin caja asignada podría salir en
  // cualquiera de las dos.
  if (input.isDefault) {
    await ctx.db.from("printers").update({ is_default: false }).neq("id", (data as { id: string }).id);
  }
  return { ok: true };
}

// Vuelve a poner en cola un ticket que quedó en error (papel, impresora apagada).
export async function retryJob(ctx: AdminCtx, id: string): Promise<Res> {
  if (!isAdminRole(ctx.role)) return noAdminCaja;
  const { error } = await ctx.db.from("print_jobs").update({ status: "pending", attempts: 0, error: null }).eq("id", id);
  return error ? { ok: false, error: amable(error) } : { ok: true };
}

// Saca un ticket de la cola y lo tira, cuando un trabajo se queda atorado.
export async function deleteJob(ctx: AdminCtx, id: string): Promise<Res> {
  if (!isAdminRole(ctx.role)) return noAdminCaja;
  const { error } = await ctx.db.from("print_jobs").delete().eq("id", id);
  return error ? { ok: false, error: amable(error) } : { ok: true };
}

// Vacía de un golpe lo que no ha salido (pendiente, imprimiendo o en error).
// Los ya impresos se conservan como historial.
export async function clearQueue(ctx: AdminCtx): Promise<Res & { removed?: number }> {
  if (!isAdminRole(ctx.role)) return noAdminCaja;
  const { data, error } = await ctx.db.from("print_jobs").delete().in("status", ["pending", "printing", "error"]).select("id");
  return error ? { ok: false, error: amable(error) } : { ok: true, removed: (data ?? []).length };
}

const aBase64 = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

// Página de prueba desde el panel: comprueba la cadena completa —cola, quien la
// vacía, impresora— sin tener que cobrar una venta de mentiras.
export async function testPrint(ctx: AdminCtx, printerId: string): Promise<Res> {
  if (!isAdminRole(ctx.role)) return noAdminCaja;
  // docType 'prueba': como 'sale' salía una nota de venta completa, con datos
  // fiscales y un total, que parecía una venta de verdad.
  const receipt: ReceiptData = {
    docType: "prueba",
    orderNumber: "PRUEBA",
    items: [],
    subtotal: 0, tax: 0, total: 0,
    attendedBy: ctx.fullName ?? "",
    meta: [{ label: "Enviada", value: formatStore(new Date()) }],
    notes: [
      "Si lees esto, la cola y el agente estan",
      "funcionando y la impresora responde.",
    ],
  };
  const { error } = await ctx.db.from("print_jobs").insert({
    printer_id: printerId,
    doc_type: "prueba",
    label: "Pagina de prueba",
    payload: aBase64(buildReceipt(receipt)),
    created_by: ctx.staffId,
  });
  return error ? { ok: false, error: amable(error) } : { ok: true };
}
