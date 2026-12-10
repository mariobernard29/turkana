import { LiveRefresh } from "@/components/live-refresh";
import { AttendanceSummaryView } from "@/components/admin/attendance-summary-view";
import { loadAttendanceReport, getAttendanceSettings } from "@/lib/attendance-data";
import { workWeek } from "@/lib/attendance";

export const dynamic = "force-dynamic";

export default async function AsistenciaResumenPage() {
  const settings = await getAttendanceSettings();
  const week = workWeek(settings.weekStart);
  const { report } = await loadAttendanceReport(week.fromKey, week.toKey);
  return (
    <>
      {/* Las tablas tienen RLS sin políticas: no hay Realtime, se repasa cada minuto. */}
      <LiveRefresh tables={[]} intervalMs={60_000} />
      <AttendanceSummaryView report={report} settings={settings} week={week} />
    </>
  );
}
