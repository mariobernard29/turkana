// attendance-admin · el panel de asistencia desde la caja de escritorio
//
// Personal y horarios, correcciones de marcajes, reportes, nómina y ajustes.
// Las tablas `attendance_*` tienen RLS activa SIN políticas (0032): sólo se
// llega a ellas con la llave de servicio, que no baja a la PC del mostrador. La
// web hace lo mismo con sus server actions; las dos usan la misma lógica, que
// aquí va copiada en _shared (scripts/copiar-a-funciones.mjs).
//
// Va aparte de `attendance` (el checador) a propósito: el checador lo usa todo
// el personal varias veces al día, y esto sólo el super admin. Tocar uno no
// pone en riesgo al otro.
//
// LA PUERTA
// `verify_jwt = true`, y el rol se vuelve a leer de la base (`quienLlama`): sólo
// pasa el super admin. Las escrituras lo vuelven a revisar en el módulo.
// El PIN llega en claro sólo al dar de alta o cambiarlo; aquí se convierte en
// hash (scrypt, mismo formato que la web y que verifica `attendance`) y nunca se
// registra ni se devuelve.
import { randomBytes, scrypt as scryptCb } from "node:crypto";
import { Buffer } from "node:buffer";
import { adminClient } from "../_shared/db.ts";
import { handleOptions, json } from "../_shared/cors.ts";
import { quienLlama } from "../_shared/staff.ts";
import * as datos from "../_shared/attendance-data.ts";
import * as asis from "../_shared/admin-asistencia.ts";
import { addDaysKey } from "../_shared/dates.ts";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `scrypt$salt$hash` en hexadecimal: el formato de `hashPin()` de la web. */
function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  return new Promise((ok, fail) =>
    scryptCb(pin, salt, 32, (e: Error | null, h: Buffer) =>
      e ? fail(e) : ok(`scrypt$${salt.toString("hex")}$${h.toString("hex")}`))
  );
}

type A = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown) => (typeof v === "number" ? v : Number(v));

function rango(a: A): { from: string; to: string } | null {
  let from = s(a.from);
  let to = s(a.to);
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) return null;
  if (from > to) {
    const t = from;
    from = to;
    to = t;
  }
  // Tope de un año, igual que la página de reportes.
  if (addDaysKey(from, 366) < to) to = addDaysKey(from, 366);
  return { from, to };
}

const OPS: Record<string, (db: datos.AttendanceDb, actor: asis.Actor, a: A) => Promise<unknown>> = {
  settings: (db) => datos.getAttendanceSettings(db),
  employees: (db, _, a) => datos.loadEmployees(db, a.includeInactive === true),
  schedules: (db) => datos.loadSchedules(db),
  report: (db, _, a) => {
    const r = rango(a);
    if (!r) return Promise.reject(new Error("Rango inválido"));
    return datos.loadAttendanceReport(db, r.from, r.to, { employeeId: s(a.employeeId) || undefined });
  },
  payroll: (db, _, a) => {
    const view = (["pagar", "curso", "fecha"] as const).find((v) => v === a.view) ?? "pagar";
    const ref = DAY_RE.test(s(a.ref)) ? s(a.ref) : undefined;
    return datos.loadPayroll(db, view, ref);
  },
  save_employee: (db, actor, a) => asis.saveEmployee(db, actor, hashPin, {
    id: s(a.id) || undefined,
    fullName: s(a.fullName),
    code: s(a.code),
    pin: s(a.pin) || undefined,
    active: a.active === true,
    payFrequency: a.payFrequency === "biweekly" ? "biweekly" : "weekly",
    payWeekday: n(a.payWeekday),
    payKind: a.payKind === "hourly" || a.payKind === "salary" ? a.payKind : null,
    payAmountPesos: a.payAmountPesos == null ? null : n(a.payAmountPesos),
  }),
  save_schedule: (db, actor, a) => asis.saveSchedule(db, actor, s(a.employeeId),
    (Array.isArray(a.days) ? a.days as A[] : []).map((d) => ({ weekday: n(d.weekday), start: s(d.start), end: s(d.end) }))),
  save_record: (db, actor, a) => asis.saveRecord(db, actor, {
    id: s(a.id) || undefined,
    employeeId: s(a.employeeId),
    inDay: s(a.inDay),
    inTime: s(a.inTime),
    outDay: s(a.outDay) || undefined,
    outTime: s(a.outTime) || undefined,
    notes: s(a.notes),
  }),
  delete_record: (db, actor, a) => asis.deleteRecord(db, actor, s(a.id)),
  save_settings: (db, actor, a) => asis.saveAttendanceSettings(db, actor, {
    weekStart: n(a.weekStart), toleranceMin: n(a.toleranceMin), reportEmail: s(a.reportEmail),
  }),
};

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;
  try {
    const staff = await quienLlama(req);
    if (!staff) return json({ ok: false, error: "Sin sesión del personal" }, 401);
    if (staff.role !== "super_admin") {
      return json({ ok: false, error: "La asistencia sólo la administra el super admin" }, 403);
    }

    const body = await req.json().catch(() => ({})) as A;
    const op = s(body.op);
    const fn = OPS[op];
    if (!fn) return json({ ok: false, error: `Operación desconocida: ${op}` }, 400);

    const data = await fn(adminClient(), { id: staff.id, role: staff.role }, (body.args ?? {}) as A);
    console.log(`[attendance-admin] ${staff.id.slice(0, 8)} · ${op}`);
    return json({ ok: true, data });
  } catch (e) {
    console.error("[attendance-admin] excepción:", e);
    return json({ ok: false, error: e instanceof Error ? e.message : "No se pudo completar la operación" }, 500);
  }
});
