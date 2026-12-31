import { loadPayroll, type PayrollView as View } from "@/lib/attendance-data";
import { PayrollView } from "@/components/admin/payroll-view";

export const dynamic = "force-dynamic";

type Search = { vista?: string; fecha?: string };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function NominaPage({ searchParams }: { searchParams: Promise<Search> }) {
  const f = await searchParams;
  const fecha = f.fecha && DAY_RE.test(f.fecha) ? f.fecha : undefined;
  const view: View = fecha ? "fecha" : f.vista === "curso" ? "curso" : "pagar";
  const { rows, settings } = await loadPayroll(view, fecha);
  return <PayrollView rows={rows} settings={settings} view={view} fecha={fecha} />;
}
