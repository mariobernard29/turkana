// Pareja de app/admin/asistencia/actions.ts. Las tablas de asistencia no tienen
// políticas: todo va a la Edge Function `attendance-admin` (sólo super admin),
// que corre la misma lógica que la web. El PDF se arma aquí con el reporte que
// devuelve; el correo del reporte usa Resend y se manda desde el panel web.
import type { AttendanceReport } from "@turkana/core/attendance";
import { buildAttendancePdf } from "@turkana/core/attendance-pdf";
import type { PdfRes } from "@turkana/core/report-pdf";
import { escribirFuncion, llamarFuncion } from "../../../funciones";

type Res = { ok: boolean; error?: string };
const F = "attendance-admin";

export const saveEmployee = (input: {
  id?: string; fullName: string; code: string; pin?: string; active: boolean;
  payFrequency: "weekly" | "biweekly"; payWeekday: number;
  payKind: "hourly" | "salary" | null; payAmountPesos: number | null;
}) => escribirFuncion<Res & { id?: string }>(F, "save_employee", input);

export const saveSchedule = (employeeId: string, days: { weekday: number; start: string; end: string }[]) =>
  escribirFuncion<Res>(F, "save_schedule", { employeeId, days });

export const saveRecord = (input: {
  id?: string; employeeId: string; inDay: string; inTime: string; outDay?: string; outTime?: string; notes: string;
}) => escribirFuncion<Res>(F, "save_record", input);

export const deleteRecord = (id: string) => escribirFuncion<Res>(F, "delete_record", { id });

export const saveAttendanceSettings = (input: { weekStart: number; toleranceMin: number; reportEmail: string }) =>
  escribirFuncion<Res>(F, "save_settings", input);

export async function attendancePdf(fromKey: string, toKey: string, employeeId?: string): Promise<PdfRes> {
  try {
    const { report } = await llamarFuncion<{ report: AttendanceReport }>(F, "report", { from: fromKey, to: toKey, employeeId });
    return buildAttendancePdf(report);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function sendReportNow(_fromKey: string, _toKey: string): Promise<Res> {
  return { ok: false, error: "El reporte por correo se manda desde el panel web: la llave de Resend sólo vive en el servidor." };
}
