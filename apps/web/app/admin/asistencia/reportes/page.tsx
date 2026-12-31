import { loadAttendanceReport, getAttendanceSettings, loadEmployees } from "@/lib/attendance-data";
import { workWeek } from "@/lib/attendance";
import { addDaysKey } from "@/lib/dates";
import { createAdminClient } from "@/lib/supabase/admin";
import { AttendanceReportsView } from "@/components/admin/attendance-reports-view";

export const dynamic = "force-dynamic";

type Search = { desde?: string; hasta?: string; persona?: string };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function AsistenciaReportesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const f = await searchParams;
  const db = createAdminClient();
  const settings = await getAttendanceSettings(db);
  const week = workWeek(settings.weekStart);

  let fromKey = f.desde && DAY_RE.test(f.desde) ? f.desde : week.fromKey;
  let toKey = f.hasta && DAY_RE.test(f.hasta) ? f.hasta : week.toKey;
  if (fromKey > toKey) [fromKey, toKey] = [toKey, fromKey];
  // Tope de un año para que nadie tumbe la página pidiendo una década.
  if (addDaysKey(fromKey, 366) < toKey) toKey = addDaysKey(fromKey, 366);

  const [{ report }, employees] = await Promise.all([
    loadAttendanceReport(fromKey, toKey, { employeeId: f.persona || undefined, db }),
    loadEmployees(db, true),
  ]);

  return (
    <AttendanceReportsView
      report={report} employees={employees} weekStart={settings.weekStart}
      fromKey={fromKey} toKey={toKey} persona={f.persona || undefined}
    />
  );
}
