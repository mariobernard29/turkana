// Pareja de app/admin/perforaciones/actions.ts para la caja de escritorio: la
// misma lógica de core con la sesión de quien entró. El correo de seguimiento lo
// arma y lo manda la Edge Function `notify` (plantilla piercing_followup, el
// mismo HTML que el panel web), porque la llave de Resend no baja a esta PC.
import * as p from "@turkana/core/admin-perforaciones";
import { FOLLOWUP_KIND_LABEL } from "@turkana/core/admin-perforaciones";
import { ctx } from "../../../personal";
import { mandarCorreo } from "../../../funciones";

type Uno<T> = T | T[] | null;
const uno = <T,>(v: Uno<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

export type PiercingInput = p.PiercingInput;

export async function savePiercing(input: PiercingInput) {
  return p.savePiercing(ctx(), input);
}
export async function sendFollowUpEmail(id: string, kind: p.PiercingKind): Promise<{ ok: boolean; error?: string }> {
  if (!p.isPiercingKind(kind)) return { ok: false, error: "Tipo de correo desconocido" };
  const { db } = ctx();
  const { data } = await db.from("piercings")
    .select("id, folio, performed_at, spots, customers(full_name, email)")
    .eq("id", id).is("deleted_at", null).maybeSingle();
  const row = data as unknown as {
    folio: string; performed_at: string; spots: string[];
    customers: Uno<{ full_name: string; email: string | null }>;
  } | null;
  if (!row) return { ok: false, error: "No se encontró la perforación" };
  const cliente = uno(row.customers);
  const email = cliente?.email?.trim();
  if (!email) return { ok: false, error: "El cliente no tiene correo registrado" };

  const r = await mandarCorreo("piercing_followup", email, {
    kind, customer_name: cliente?.full_name ?? "", performed_at: row.performed_at, spots: row.spots,
  });
  if (!r.ok) return r;
  return p.markFollowUpSent(db, id, kind, "email_sent", `${FOLLOWUP_KIND_LABEL[kind]} enviado`, `${row.folio} → ${email}`);
}
export async function markFollowUpWhatsapp(id: string, kind: p.PiercingKind) {
  return p.markFollowUpWhatsapp(ctx(), id, kind);
}
export async function deletePiercing(id: string) {
  return p.deletePiercing(ctx(), id);
}
