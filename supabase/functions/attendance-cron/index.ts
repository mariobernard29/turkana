// attendance-cron · el reporte semanal de asistencia, sin Vercel
//
// Lo que hoy hace /api/cron/asistencia en Vercel, pero desde Supabase: pg_cron
// la llama una vez al día (migración 0047) y sólo manda algo el día en que
// empieza la semana laboral, por la semana que acaba de cerrar. El armado del
// correo y del PDF es el mismo que el de la web (_shared, copiado de core); el
// envío pasa por `notify`, que es quien tiene la llave de Resend.
//
// NO SE REPITE: la semana enviada se guarda en app_settings. Mientras corran las
// dos (Vercel y ésta), la que llegue segunda ve "ya se envió esta semana" y no
// manda nada. Así se puede comparar una semana entera antes de apagar Vercel.
//
// LA PUERTA
// `verify_jwt = false` porque pg_cron no tiene un JWT que mandar. En su lugar
// manda `x-cron-secret`, un secreto aleatorio que vive en Vault (lo crea la 0047
// y nunca sale de la base); esta función lo compara con `cron_secret_ok()`, que
// sólo puede llamar service_role. Sin el secreto correcto: 401 y nada más.
//
// `?prueba=1` dice qué haría (semana, destinatarios, personas) sin mandar ni
// marcar nada.
import { adminClient } from "../_shared/db.ts";
import { json } from "../_shared/cors.ts";
import * as datos from "../_shared/attendance-data.ts";
import { attendanceEmail, weeklyReportWindow } from "../_shared/attendance-email.ts";
import { buildAttendancePdfBytes } from "../_shared/attendance-pdf.ts";
import { bytesABase64 } from "../_shared/bytes.ts";

Deno.serve(async (req) => {
  const db = adminClient();

  const secreto = req.headers.get("x-cron-secret") ?? "";
  if (!secreto) return json({ ok: false }, 401);
  const { data: valido, error: errSecreto } = await db.rpc("cron_secret_ok", { p_secret: secreto });
  if (errSecreto || valido !== true) return json({ ok: false }, 401);

  const prueba = new URL(req.url).searchParams.get("prueba") === "1";

  try {
    const settings = await datos.getAttendanceSettings(db);
    const w = weeklyReportWindow(settings, new Date());
    if (!w.due) {
      console.log("[attendance-cron]", w.reason);
      return json({ ok: true, sent: false, reason: w.reason, ...(prueba ? { prueba: true, destinatarios: settings.recipients.length } : {}) });
    }
    if (!settings.recipients.length) {
      console.log("[attendance-cron] sin correo configurado");
      return json({ ok: true, sent: false, reason: "No hay correo configurado (asistencia ni administración)" });
    }

    const { report } = await datos.loadAttendanceReport(db, w.fromKey, w.toKey);
    const mail = attendanceEmail(report, w.fromKey, w.toKey);
    if (prueba) {
      return json({ ok: true, sent: false, prueba: true, semana: [w.fromKey, w.toKey], destinatarios: settings.recipients.length, personas: report.employees.length });
    }

    const pdf = await buildAttendancePdfBytes(report);
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/notify`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        template: "admin_alert",
        to: settings.recipients,
        data: {
          subject: mail.subject, title: mail.title, inner: mail.inner,
          attachments: [{ filename: mail.filename, content: bytesABase64(pdf) }],
        },
      }),
    });
    const res = await r.json().catch(() => ({}));
    if (!r.ok || !(res as { ok?: boolean }).ok) {
      const error = (res as { error?: string }).error ?? `notify ${r.status}`;
      console.error("[attendance-cron] no se mandó:", error);
      return json({ ok: false, sent: false, reason: error }, 502);
    }

    await datos.setSetting(db, datos.ATTENDANCE_KEYS.lastWeek, w.fromKey);
    console.log(`[attendance-cron] enviado: semana ${w.fromKey} a ${w.toKey}`);
    return json({ ok: true, sent: true, reason: `semana ${w.fromKey} a ${w.toKey}` });
  } catch (e) {
    console.error("[attendance-cron]", e);
    return json({ ok: false, error: String(e) }, 500);
  }
});
