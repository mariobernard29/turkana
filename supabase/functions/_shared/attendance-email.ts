// GENERADO por scripts/copiar-a-funciones.mjs desde packages/core/src/attendance-email.ts.
// No lo edites aquí.
// El correo semanal de asistencia: resumen por persona en el cuerpo y el PDF
// completo adjunto. Lo arman igual el botón "Enviar ahora" de la web y la Edge
// Function `attendance-cron` que lo manda sola cada semana; el envío (Resend) es
// de quien llama.
import { formatMinutes, workWeek, type AttendanceReport } from "./attendance.ts";
import { addDaysKey, businessDayKey } from "./dates.ts";
import { attendancePeriodText } from "./attendance-pdf.ts";

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function attendanceEmail(report: AttendanceReport, fromKey: string, toKey: string) {
  const th = (t: string, right = false) =>
    `<th style="padding:6px 4px;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#a08c6b;text-align:${right ? "right" : "left"};border-bottom:1px solid #eee">${t}</th>`;
  const td = (t: string, right = false, color = "#2b2b2b") =>
    `<td style="padding:6px 4px;font-size:13px;color:${color};text-align:${right ? "right" : "left"};border-bottom:1px solid #f3f3f3">${t}</td>`;

  const rows = report.employees.map(({ employee, totals: t }) => `<tr>
      ${td(esc(employee.full_name))}
      ${td(String(t.daysWorked), true)}
      ${td(formatMinutes(t.workedMin), true)}
      ${td(t.lateCount ? `${t.lateCount} (${formatMinutes(t.lateMin)})` : "0", true, t.lateCount ? "#b45309" : "#2b2b2b")}
      ${td(String(t.absences), true, t.absences ? "#dc2626" : "#2b2b2b")}
      ${td(String(t.missingOut), true, t.missingOut ? "#b45309" : "#2b2b2b")}
    </tr>`).join("");

  const inner = `
    <p style="margin:0 0 4px;font-size:13px"><strong>Periodo:</strong> ${attendancePeriodText(fromKey, toKey)}</p>
    <p style="margin:0 0 16px;font-size:13px;color:#8a8a8a">Tolerancia de ${report.toleranceMin} min. El detalle día por día va en el PDF adjunto.</p>
    ${report.employees.length === 0
      ? `<p style="font-size:13px;color:#999">No hay personal registrado.</p>`
      : `<table style="width:100%;border-collapse:collapse">
          <tr>${th("Persona")}${th("Días", true)}${th("Horas", true)}${th("Retardos", true)}${th("Faltas", true)}${th("Sin salida", true)}</tr>
          ${rows}
        </table>`}`;

  return {
    subject: `🕘 Asistencia semanal — ${attendancePeriodText(fromKey, toKey)}`,
    title: "Reporte de asistencia",
    inner,
    filename: `asistencia-${fromKey}-a-${toKey}.pdf`,
  };
}

/**
 * ¿Toca mandar hoy? Sólo el día en que EMPIEZA la semana laboral (con semana
 * mié→mar: el miércoles) y por la semana que acaba de cerrar. La semana enviada
 * se guarda: si el aviso corre dos veces —o desde dos lugares— no se repite.
 */
export function weeklyReportWindow(
  settings: { weekStart: number; lastReportWeek: string | null },
  now: Date = new Date(),
): { due: true; fromKey: string; toKey: string } | { due: false; reason: string } {
  const current = workWeek(settings.weekStart, now);
  if (businessDayKey(now) !== current.fromKey) return { due: false, reason: "hoy no empieza la semana laboral" };
  const fromKey = addDaysKey(current.fromKey, -7);
  const toKey = addDaysKey(current.fromKey, -1);
  if (settings.lastReportWeek === fromKey) return { due: false, reason: "ya se envió esta semana" };
  return { due: true, fromKey, toKey };
}
