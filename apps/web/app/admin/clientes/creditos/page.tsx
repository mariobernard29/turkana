import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadCredits } from "@turkana/core/admin-clientes";
import { CreditsManager, type CreditRow } from "@/components/admin/credits-manager";

export const dynamic = "force-dynamic";

async function load(): Promise<CreditRow[]> {
  return loadCredits(createAdminClient()).catch(() => []);
}

export default async function CreditosPage() {
  const rows = await load();
  const withBalance = rows.filter((r) => r.balance > 0).length;
  return (
    <div>
      <Link href="/admin/clientes" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Clientes
      </Link>
      <h1 className="mb-1 text-3xl text-ink">Créditos</h1>
      <p className="mb-6 text-sm text-muted">{withBalance} con saldo deudor · {rows.length} cuentas</p>
      <CreditsManager rows={rows} />
    </div>
  );
}
