import { createAdminClient } from "@/lib/supabase/admin";
import { LiveRefresh } from "@/components/live-refresh";
import { loadInventory as loadInv } from "@turkana/core/admin-inventario";
import { InventoryManager, type InvRow } from "@/components/admin/inventory-manager";

export const dynamic = "force-dynamic";

async function loadInventory(): Promise<InvRow[]> {
  return loadInv(createAdminClient());
}

export default async function InventoryPage() {
  const rows = await loadInventory();
  const totalUnits = rows.reduce((s, r) => s + r.stock, 0);

  return (
    <div>
      <LiveRefresh tables={["stock_levels", "product_variants", "products"]} />
      <h1 className="mb-1 text-3xl text-ink">Inventario</h1>
      <p className="mb-8 text-sm text-muted">
        {rows.length} variantes · {totalUnits} piezas en total · un solo almacén para el
        mostrador y la tienda en línea
      </p>
      <InventoryManager rows={rows} />
    </div>
  );
}
