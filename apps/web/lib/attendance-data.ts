// Vive en @turkana/core/attendance-data (la comparte la Edge Function
// `attendance-admin`, que usa la caja de escritorio). Aquí se conservan las
// firmas de siempre, con la llave de servicio de la web por omisión.
import { createAdminClient } from "@/lib/supabase/admin";
import * as ad from "@turkana/core/attendance-data";

export {
  ATTENDANCE_KEYS, setSetting, loadEmployees, loadSchedules, loadRecords,
  type AttendanceSettings, type PayrollView, type PayrollRow,
} from "@turkana/core/attendance-data";

type DB = ReturnType<typeof createAdminClient>;

export function getAttendanceSettings(db: DB = createAdminClient()) {
  return ad.getAttendanceSettings(db);
}

export function loadAttendanceReport(fromKey: string, toKey: string, opts: { employeeId?: string; db?: DB } = {}) {
  return ad.loadAttendanceReport(opts.db ?? createAdminClient(), fromKey, toKey, { employeeId: opts.employeeId });
}

export function loadPayroll(view: ad.PayrollView, refKey?: string, db: DB = createAdminClient()) {
  return ad.loadPayroll(db, view, refKey);
}
