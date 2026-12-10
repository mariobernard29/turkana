"use server";

// Envolturas de la web sobre @turkana/core/admin-perforaciones (la misma lógica
// que usa la caja de escritorio). Sólo el correo de seguimiento vive aquí: usa
// la llave de Resend, que no sale del servidor.
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sanitizeSpots } from "@/lib/piercings";
import { sendPiercingEmail, type PiercingEmailKind } from "@/lib/piercing-email";
import * as p from "@turkana/core/admin-perforaciones";

export type PiercingInput = p.PiercingInput;
type Res = { ok: boolean; error?: string };

async function ctx() {
  const staff = await requireStaff();
  return { db: createAdminClient(), staffId: staff.id, role: staff.role };
}

function revalidate(id?: string) {
  revalidatePath("/admin/perforaciones");
  if (id) revalidatePath(`/admin/perforaciones/${id}`);
}

export async function savePiercing(input: PiercingInput): Promise<Res & { id?: string }> {
  const r = await p.savePiercing(await ctx(), input);
  if (r.ok) revalidate(r.id);
  return r;
}

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export async function sendFollowUpEmail(id: string, kind: PiercingEmailKind): Promise<Res> {
  const { db } = await ctx();
  if (!p.isPiercingKind(kind)) return { ok: false, error: "Tipo de correo desconocido" };

  const { data } = await db
    .from("piercings")
    .select("id, folio, performed_at, spots, customers(full_name, email)")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  const row = data as unknown as {
    folio: string; performed_at: string; spots: string[];
    customers: { full_name: string; email: string | null } | { full_name: string; email: string | null }[] | null;
  } | null;
  if (!row) return { ok: false, error: "No se encontró la perforación" };

  const customer = one(row.customers);
  const email = customer?.email?.trim();
  if (!email) return { ok: false, error: "El cliente no tiene correo registrado" };

  const res = await sendPiercingEmail(kind, email, {
    customerName: customer?.full_name ?? "",
    performedAt: row.performed_at,
    spots: sanitizeSpots(row.spots),
  });
  if (!res.ok) return res;

  const r = await p.markFollowUpSent(db, id, kind, "email_sent", `${p.FOLLOWUP_KIND_LABEL[kind]} enviado`, `${row.folio} → ${email}`);
  revalidate(id);
  return r;
}

export async function markFollowUpWhatsapp(id: string, kind: PiercingEmailKind): Promise<Res> {
  const r = await p.markFollowUpWhatsapp(await ctx(), id, kind);
  revalidate(id);
  return r;
}

export async function deletePiercing(id: string): Promise<Res> {
  const r = await p.deletePiercing(await ctx(), id);
  revalidate();
  return r;
}
