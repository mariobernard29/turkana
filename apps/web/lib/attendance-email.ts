// Correo del reporte de asistencia: resumen en el cuerpo + PDF completo adjunto.
// Lo manda el botón de prueba del panel y, mientras siga en Vercel, el cron
// semanal (app/api/cron/asistencia). El armado vive en @turkana/core/attendance-email
// y lo comparte la Edge Function `attendance-cron`.
import { sendAdminEmail } from "@/lib/admin-alerts";
import { buildAttendancePdfBytes } from "@/lib/attendance-pdf";
import { loadAttendanceReport, ATTENDANCE_KEYS, getAttendanceSettings, setSetting } from "@/lib/attendance-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { attendanceEmail, weeklyReportWindow } from "@turkana/core/attendance-email";
import { bytesABase64 } from "@turkana/core/bytes";

export async function sendAttendanceReport(fromKey: string, toKey: string): Promise<{ ok: boolean; error?: string }> {
  const { report, settings } = await loadAttendanceReport(fromKey, toKey);
  if (!settings.recipients.length) {
    return { ok: false, error: "No hay correo configurado (asistencia ni administración)" };
  }
  const mail = attendanceEmail(report, fromKey, toKey);
  const pdf = await buildAttendancePdfBytes(report);
  const ok = await sendAdminEmail(
    settings.recipients, mail.subject, mail.title, mail.inner,
    [{ filename: mail.filename, content: bytesABase64(pdf) }],
  );
  return ok ? { ok: true } : { ok: false, error: "Resend no aceptó el correo (revisa la configuración)" };
}

/** Lo llama el cron diario: manda la semana que cerró, una sola vez. */
export async function runWeeklyAttendanceReport(now: Date = new Date()): Promise<{ sent: boolean; reason: string }> {
  const db = createAdminClient();
  const w = weeklyReportWindow(await getAttendanceSettings(db), now);
  if (!w.due) return { sent: false, reason: w.reason };

  const res = await sendAttendanceReport(w.fromKey, w.toKey);
  if (!res.ok) return { sent: false, reason: res.error ?? "error" };
  await setSetting(db, ATTENDANCE_KEYS.lastWeek, w.fromKey);
  return { sent: true, reason: `semana ${w.fromKey} a ${w.toKey}` };
}
