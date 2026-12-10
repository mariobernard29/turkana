// Perforaciones del panel admin: listado, ficha y registro, más la marca de
// los seguimientos. Lo comparten la web (llave de servicio) y la caja de
// escritorio (sesión del personal, bajo la RLS: piercings es is_staff()).
// Mandar el correo de seguimiento sigue en la web: la llave de Resend no sale
// del servidor.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, TablesUpdate } from "./database.types";
import { findOrCreateCustomer } from "./customers";
import { cutoffDate, MONTH_DAYS, sanitizeSpots, WEEK_DAYS } from "./piercings";
import type { AdminCtx } from "./admin-catalogo";

type DB = SupabaseClient<Database>;
type Res = { ok: boolean; error?: string };
export type PiercingKind = "care" | "week" | "month";

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export type PiercingInput = {
  id?: string;
  name: string;
  phone?: string;
  email?: string;
  performedAt: string; // YYYY-MM-DD
  batchNumber?: string;
  spots: string[];
  notes?: string;
};

export type PiercingListRow = {
  id: string;
  folio: string;
  performed_at: string;
  batch_number: string | null;
  spots: string[];
  week_email_sent_at: string | null;
  month_email_sent_at: string | null;
  customers: { full_name: string; phone: string | null } | { full_name: string; phone: string | null }[] | null;
};

export type PiercingFilters = { q?: string; desde?: string; hasta?: string; seg?: string };

export async function loadPiercings(db: DB, f: PiercingFilters): Promise<PiercingListRow[]> {
  let query = db
    .from("piercings")
    .select("id, folio, performed_at, batch_number, spots, week_email_sent_at, month_email_sent_at, customers(full_name, phone)")
    .is("deleted_at", null)
    .order("performed_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200);

  // Buscador: el folio y el lote viven aquí, pero el nombre y el teléfono están
  // en customers. PostgREST no cruza un OR entre la tabla base y el embed, así
  // que primero se resuelven los ids del cliente y luego van en un solo .or().
  const term = (f.q ?? "").trim().replace(/[%,()]/g, "");
  if (term) {
    const clauses = [`folio.ilike.%${term}%`, `batch_number.ilike.%${term}%`];
    const digits = term.replace(/\D/g, "");
    const custOr = [
      `full_name.ilike.%${term}%`,
      `phone.ilike.%${term}%`,
      // phone_digits (columna generada de 0024) permite buscar "6681234567"
      // aunque el teléfono se haya guardado como "668 123 4567".
      ...(digits.length >= 4 ? [`phone_digits.ilike.%${digits}%`] : []),
    ].join(",");
    const { data: cust } = await db.from("customers").select("id").is("deleted_at", null).or(custOr).limit(300);
    const ids = ((cust as unknown as { id: string }[]) ?? []).map((c) => c.id);
    if (ids.length) clauses.push(`customer_id.in.(${ids.join(",")})`);
    query = query.or(clauses.join(","));
  }

  if (f.desde) query = query.gte("performed_at", f.desde);
  if (f.hasta) query = query.lte("performed_at", f.hasta);

  // "Al corriente" = ni el semanal ni el mensual vencidos sin enviar.
  const d7 = cutoffDate(WEEK_DAYS);
  const d30 = cutoffDate(MONTH_DAYS);
  if (f.seg === "semanal") {
    query = query.is("week_email_sent_at", null).lte("performed_at", d7);
  } else if (f.seg === "mensual") {
    query = query.is("month_email_sent_at", null).lte("performed_at", d30);
  } else if (f.seg === "corriente") {
    query = query.or(
      `and(or(week_email_sent_at.not.is.null,performed_at.gt.${d7}),` +
        `or(month_email_sent_at.not.is.null,performed_at.gt.${d30}))`,
    );
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data as unknown as PiercingListRow[]) ?? [];
}

export type PiercingDetail = {
  id: string;
  folio: string;
  performed_at: string;
  batch_number: string | null;
  spots: string[];
  notes: string | null;
  care_email_sent_at: string | null;
  week_email_sent_at: string | null;
  month_email_sent_at: string | null;
  customer: { id: string; full_name: string; email: string | null; phone: string | null } | null;
};

export async function loadPiercing(db: DB, id: string): Promise<PiercingDetail | null> {
  const { data, error } = await db
    .from("piercings")
    .select("id, folio, performed_at, batch_number, spots, notes, care_email_sent_at, week_email_sent_at, month_email_sent_at, customers(id, full_name, email, phone)")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const { customers, ...p } = data as unknown as Omit<PiercingDetail, "customer"> & {
    customers: PiercingDetail["customer"] | NonNullable<PiercingDetail["customer"]>[] | null;
  };
  return { ...p, customer: one(customers) };
}

const EMAIL_RE = /^\S+@\S+\.\S+$/;

export async function savePiercing(ctx: AdminCtx, input: PiercingInput): Promise<Res & { id?: string }> {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "El nombre del cliente es obligatorio" };

  const email = input.email?.trim().toLowerCase() || "";
  if (email && !EMAIL_RE.test(email)) return { ok: false, error: "El correo no tiene un formato válido" };

  const spots = sanitizeSpots(input.spots);
  if (spots.length === 0) return { ok: false, error: "Marca al menos un punto en la oreja" };

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.performedAt)) return { ok: false, error: "La fecha no es válida" };

  try {
    // Reutiliza el cliente si ya existe (dedupe por correo y por teléfono).
    const customerId = await findOrCreateCustomer(ctx.db, {
      name,
      email: email || undefined,
      phone: input.phone?.trim() || undefined,
    });

    const row = {
      customer_id: customerId,
      performed_at: input.performedAt,
      batch_number: input.batchNumber?.trim() || null,
      spots,
      notes: input.notes?.trim() || null,
    };

    let id = input.id;
    if (id) {
      const { error } = await ctx.db.from("piercings").update(row).eq("id", id);
      if (error) return { ok: false, error: error.message };
    } else {
      const { data, error } = await ctx.db.from("piercings").insert({ ...row, created_by: ctx.staffId }).select("id").single();
      if (error) return { ok: false, error: error.message };
      id = (data as { id: string }).id;
    }
    return { ok: true, id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "No se pudo guardar la perforación" };
  }
}

// Un objeto con llave calculada pierde el tipo de la columna, así que cada tipo
// de seguimiento arma su propia marca.
const SENT_PATCH: Record<PiercingKind, (ts: string) => TablesUpdate<"piercings">> = {
  care: (ts) => ({ care_email_sent_at: ts }),
  week: (ts) => ({ week_email_sent_at: ts }),
  month: (ts) => ({ month_email_sent_at: ts }),
};

export const FOLLOWUP_KIND_LABEL: Record<PiercingKind, string> = {
  care: "Instrucciones de cuidado",
  week: "Seguimiento semanal",
  month: "Seguimiento mensual",
};

export const isPiercingKind = (k: string): k is PiercingKind => k in SENT_PATCH;

/**
 * Sella la columna del seguimiento y deja aviso en el dashboard. El aviso es
 * secundario: con la sesión del personal la RLS de notifications todavía no
 * deja insertar, y eso no debe impedir marcar el seguimiento.
 */
export async function markFollowUpSent(
  db: DB, id: string, kind: PiercingKind, type: string, title: string, body: string,
): Promise<Res> {
  const { error } = await db.from("piercings").update(SENT_PATCH[kind](new Date().toISOString())).eq("id", id);
  if (error) return { ok: false, error: error.message };
  await db.from("notifications").insert({ type, title, body, data: { piercing_id: id, kind }, target_role: "admin" });
  return { ok: true };
}

// El envío por WhatsApp lo hace el equipo (abre wa.me con el mensaje armado);
// aquí sólo queda registrar que ya se mandó.
export async function markFollowUpWhatsapp(ctx: AdminCtx, id: string, kind: PiercingKind): Promise<Res> {
  if (!isPiercingKind(kind)) return { ok: false, error: "Tipo de seguimiento desconocido" };
  const { data } = await ctx.db.from("piercings").select("id, folio, customers(phone)").eq("id", id).is("deleted_at", null).maybeSingle();
  const p = data as unknown as { folio: string; customers: { phone: string | null } | { phone: string | null }[] | null } | null;
  if (!p) return { ok: false, error: "No se encontró la perforación" };
  const phone = one(p.customers)?.phone?.trim();
  if (!phone) return { ok: false, error: "El cliente no tiene teléfono registrado" };
  return markFollowUpSent(ctx.db, id, kind, "whatsapp_sent", `${FOLLOWUP_KIND_LABEL[kind]} enviado por WhatsApp`, `${p.folio} → ${phone}`);
}

export async function deletePiercing(ctx: AdminCtx, id: string): Promise<Res> {
  const { error } = await ctx.db.from("piercings").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  return error ? { ok: false, error: error.message } : { ok: true };
}
