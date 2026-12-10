"use server";

// Administración de asistencia: SÓLO super_admin. La lógica vive en
// @turkana/core/admin-asistencia (la comparte la Edge Function
// `attendance-admin`, que usa la caja de escritorio) y vuelve a revisar el rol en
// cada acción. Aquí se pone la sesión, la llave de servicio, el hash del PIN y el
// refresco de página; el correo del reporte se queda aquí porque usa Resend.
import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashPin } from "@/lib/attendance-pin";
import { loadAttendanceReport } from "@/lib/attendance-data";
import { buildAttendancePdf } from "@/lib/attendance-pdf";
import { sendAttendanceReport } from "@/lib/attendance-email";
import * as as from "@turkana/core/admin-asistencia";
import type { PdfRes } from "@/lib/report-pdf";

type Res = { ok: boolean; error?: string };
type Args<F> = F extends (db: never, actor: never, ...rest: infer R) => unknown ? R : never;

const PATH = "/admin/asistencia";
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

async function con<T extends Res>(fn: (db: ReturnType<typeof createAdminClient>, actor: as.Actor) => Promise<T>): Promise<T> {
  const staff = await requireSuperAdmin();
  const r = await fn(createAdminClient(), { id: staff.id, role: staff.role });
  if (r.ok) revalidatePath(PATH, "layout");
  return r;
}

export async function saveEmployee(input: Args<typeof as.saveEmployee>[1]) {
  return con((db, a) => as.saveEmployee(db, a, hashPin, input));
}
export async function saveSchedule(employeeId: string, days: { weekday: number; start: string; end: string }[]) {
  return con((db, a) => as.saveSchedule(db, a, employeeId, days));
}
export async function saveRecord(input: Args<typeof as.saveRecord>[0]) {
  return con((db, a) => as.saveRecord(db, a, input));
}
export async function deleteRecord(id: string) {
  return con((db, a) => as.deleteRecord(db, a, id));
}
export async function saveAttendanceSettings(input: Args<typeof as.saveAttendanceSettings>[0]) {
  return con((db, a) => as.saveAttendanceSettings(db, a, input));
}

// ── Reportes ────────────────────────────────────────────────────────────────
export async function attendancePdf(fromKey: string, toKey: string, employeeId?: string): Promise<PdfRes> {
  await requireSuperAdmin();
  if (!DAY_RE.test(fromKey) || !DAY_RE.test(toKey) || fromKey > toKey) return { ok: false, error: "Rango inválido" };
  const { report } = await loadAttendanceReport(fromKey, toKey, { employeeId: employeeId || undefined });
  return buildAttendancePdf(report);
}

export async function sendReportNow(fromKey: string, toKey: string): Promise<Res> {
  await requireSuperAdmin();
  if (!DAY_RE.test(fromKey) || !DAY_RE.test(toKey) || fromKey > toKey) return { ok: false, error: "Rango inválido" };
  return sendAttendanceReport(fromKey, toKey);
}
