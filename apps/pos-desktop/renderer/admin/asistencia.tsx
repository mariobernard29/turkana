// Asistencia y nómina (sólo super admin). Las vistas y formularios son los del
// panel web; los datos llegan de la Edge Function `attendance-admin`, porque las
// tablas no tienen políticas y la llave de servicio no baja a esta PC.
import { useEffect } from "react";
import { addDaysKey } from "@turkana/core/dates";
import { workWeek, type AttendanceEmployee, type AttendanceReport, type AttendanceSchedule } from "@turkana/core/attendance";
import type { AttendanceSettings, PayrollRow, PayrollView as Vista } from "@turkana/core/attendance-data";
import { AttendanceTabs } from "@/components/admin/attendance-tabs";
import { AttendanceSummaryView } from "@/components/admin/attendance-summary-view";
import { AttendanceReportsView } from "@/components/admin/attendance-reports-view";
import { PayrollView } from "@/components/admin/payroll-view";
import { AttendanceStaffManager } from "@/components/admin/attendance-staff-manager";
import { AttendanceSettingsForm } from "@/components/admin/attendance-settings-form";
import { llamarFuncion } from "../funciones";
import { Cargando, useDatos } from "./comun";

const F = "attendance-admin";
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ajustes = () => llamarFuncion<AttendanceSettings>(F, "settings");
const reporte = (from: string, to: string, employeeId?: string) =>
  llamarFuncion<{ report: AttendanceReport; settings: AttendanceSettings }>(F, "report", { from, to, employeeId });

function Marco({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-6 print:hidden">
        <h1 className="mb-1 text-3xl text-ink">Asistencia</h1>
        <p className="mb-4 text-sm text-muted">Entradas y salidas del personal checadas en el POS.</p>
        <AttendanceTabs />
      </div>
      {children}
    </div>
  );
}

export function Asistencia({ camino, params }: { camino: string; params: URLSearchParams }) {
  let pantalla: React.ReactNode;
  if (camino === "/admin/asistencia/reportes") pantalla = <Reportes params={params} />;
  else if (camino === "/admin/asistencia/nomina") pantalla = <Nomina params={params} />;
  else if (camino === "/admin/asistencia/personal") pantalla = <Personal />;
  else if (camino === "/admin/asistencia/ajustes") pantalla = <Ajustes />;
  else pantalla = <Resumen />;
  return <Marco>{pantalla}</Marco>;
}

function Resumen() {
  const { datos, error, recargar } = useDatos(async () => {
    const settings = await ajustes();
    const week = workWeek(settings.weekStart);
    const { report } = await reporte(week.fromKey, week.toKey);
    return { settings, week, report };
  }, []);
  // Sin Realtime en estas tablas (no tienen políticas): se repasa cada minuto.
  useEffect(() => {
    const t = setInterval(recargar, 60_000);
    return () => clearInterval(t);
  }, [recargar]);
  if (!datos) return <Cargando error={error} />;
  return <AttendanceSummaryView report={datos.report} settings={datos.settings} week={datos.week} />;
}

function Reportes({ params }: { params: URLSearchParams }) {
  const clave = params.toString();
  const { datos, error } = useDatos(async () => {
    const settings = await ajustes();
    const week = workWeek(settings.weekStart);
    const desde = params.get("desde") ?? "";
    const hasta = params.get("hasta") ?? "";
    let fromKey = DAY_RE.test(desde) ? desde : week.fromKey;
    let toKey = DAY_RE.test(hasta) ? hasta : week.toKey;
    if (fromKey > toKey) [fromKey, toKey] = [toKey, fromKey];
    if (addDaysKey(fromKey, 366) < toKey) toKey = addDaysKey(fromKey, 366);
    const persona = params.get("persona") || undefined;
    const [{ report }, employees] = await Promise.all([
      reporte(fromKey, toKey, persona),
      llamarFuncion<AttendanceEmployee[]>(F, "employees", { includeInactive: true }),
    ]);
    return { settings, report, employees, fromKey, toKey, persona };
  }, [clave]);
  if (!datos) return <Cargando error={error} />;
  return (
    <AttendanceReportsView
      key={clave} report={datos.report} employees={datos.employees} weekStart={datos.settings.weekStart}
      fromKey={datos.fromKey} toKey={datos.toKey} persona={datos.persona}
    />
  );
}

function Nomina({ params }: { params: URLSearchParams }) {
  const f = params.get("fecha") ?? "";
  const fecha = DAY_RE.test(f) ? f : undefined;
  const view: Vista = fecha ? "fecha" : params.get("vista") === "curso" ? "curso" : "pagar";
  const { datos, error } = useDatos(
    () => llamarFuncion<{ rows: PayrollRow[]; settings: AttendanceSettings }>(F, "payroll", { view, ref: fecha }),
    [view, fecha],
  );
  if (!datos) return <Cargando error={error} />;
  return <PayrollView key={`${view}-${fecha}`} rows={datos.rows} settings={datos.settings} view={view} fecha={fecha} />;
}

function Personal() {
  const { datos, error } = useDatos(() => Promise.all([
    llamarFuncion<AttendanceEmployee[]>(F, "employees", { includeInactive: true }),
    llamarFuncion<AttendanceSchedule[]>(F, "schedules"),
  ]), []);
  if (!datos) return <Cargando error={error} />;
  return <AttendanceStaffManager employees={datos[0]} schedules={datos[1]} />;
}

function Ajustes() {
  const { datos: s, error } = useDatos(ajustes, []);
  if (!s) return <Cargando error={error} />;
  return (
    <AttendanceSettingsForm
      weekStart={s.weekStart}
      toleranceMin={s.toleranceMin}
      reportEmail={s.reportEmail}
      fallbackEmails={s.reportEmail ? [] : s.recipients}
      lastReportWeek={s.lastReportWeek}
    />
  );
}
