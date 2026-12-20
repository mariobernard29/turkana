// Pareja de app/admin/asistencia/actions.ts. Las tablas de asistencia no tienen
// políticas: todo va a la Edge Function `attendance-admin` (sólo super admin),
// que corre la misma lógica que la web. El PDF se arma aquí con el reporte que
// devuelve, y el correo sale por la Edge Function `notify` (como el envío
// semanal de `attendance-cron`).
import type { AttendanceReport } from "@turkana/core/attendance";
import { buildAttendancePdf, buildAttendancePdfBytes } from "@turkana/core/attendance-pdf";
import { attendanceEmail } from "@turkana/core/attendance-email";
import { bytesABase64 } from "@turkana/core/bytes";
import type { AttendanceSettings } from "@turkana/core/attendance-data";
import type { PdfRes } from "@turkana/core/report-pdf";
import { escribirFuncion, llamarFuncion, mandarCorreo } from "../../../funciones";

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

const DIA = /^\d{4}-\d{2}-\d{2}$/;

export async function sendReportNow(fromKey: string, toKey: string): Promise<Res> {
  if (!DIA.test(fromKey) || !DIA.test(toKey) || fromKey > toKey) return { ok: false, error: "Rango inválido" };
  try {
    const [settings, { report }] = await Promise.all([
      llamarFuncion<AttendanceSettings>(F, "settings"),
      llamarFuncion<{ report: AttendanceReport }>(F, "report", { from: fromKey, to: toKey }),
    ]);
    if (!settings.recipients.length) return { ok: false, error: "No hay correo configurado (asistencia ni administración)" };
    const mail = attendanceEmail(report, fromKey, toKey);
    const pdf = await buildAttendancePdfBytes(report);
    return mandarCorreo("admin_alert", settings.recipients, {
      subject: mail.subject, title: mail.title, inner: mail.inner,
      attachments: [{ filename: mail.filename, content: bytesABase64(pdf) }],
    });
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
