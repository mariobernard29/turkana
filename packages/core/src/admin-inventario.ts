// Inventario del panel admin: la lista de existencias y los movimientos a mano.
// Recibe `ctx` (cliente de Supabase y quién mueve): llave de servicio en la web,
// sesión del personal en la caja de escritorio (pide inventario.ajustar).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { MAIN_LOCATION_KEY } from "./inventory";
import { fetchAll } from "./paginate";
import type { AdminCtx } from "./admin-catalogo";

type DB = SupabaseClient<Database>;
type Ctx = AdminCtx;

async function mainLocationId(db: DB): Promise<string | null> {
  const { data } = await db
    .from("inventory_locations").select("id").eq("key", MAIN_LOCATION_KEY).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

async function ensureStock(db: DB, variantId: string, locationId: string) {
  const { data, error } = await db
    .from("stock_levels").select("id, quantity")
    .eq("variant_id", variantId).eq("location_id", locationId).maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return data as unknown as { id: string; quantity: number };
  const { data: created, error: e2 } = await db
    .from("stock_levels")
    .insert({ variant_id: variantId, location_id: locationId, quantity: 0 })
    .select("id, quantity").single();
  if (e2) throw new Error(e2.message);
  return created as unknown as { id: string; quantity: number };
}

export type MovementInput = {
  variantId: string;
  type: "entrada" | "salida" | "ajuste";
  quantity: number;
  notes?: string;
};

// Hay un solo almacén: el mostrador y la tienda en línea comparten existencias,
// así que ya no se elige a dónde va el movimiento ni se traspasa entre bodegas.
//
// La existencia se cambia "si sigue siendo la que leí" (compara y cambia): si
// entre leer y escribir se vendió una pieza en la caja, el cambio no pisa esa
// venta; se vuelve a leer y se recalcula.
export async function applyMovement(ctx: Ctx, input: MovementInput): Promise<{ ok: boolean; error?: string }> {
  const { db, staffId } = ctx;
  if (!Number.isInteger(input.quantity) || input.quantity < 0) return { ok: false, error: "Cantidad inválida" };

  try {
    const locId = await mainLocationId(db);
    if (!locId) return { ok: false, error: "Almacén no configurado" };

    for (let intento = 0; intento < 5; intento++) {
      const row = await ensureStock(db, input.variantId, locId);
      const current = row.quantity;

      let newQty: number;
      if (input.type === "entrada") newQty = current + input.quantity;
      else if (input.type === "salida") {
        if (current < input.quantity) return { ok: false, error: "Stock insuficiente" };
        newQty = current - input.quantity;
      } else newQty = input.quantity; // ajuste: fija la cantidad absoluta
      const moveQty = newQty - current;

      const { data: cambiado, error } = await db.from("stock_levels")
        .update({ quantity: newQty, updated_at: new Date().toISOString() })
        .eq("id", row.id).eq("quantity", current)
        .select("id");
      if (error) return { ok: false, error: error.message };
      if (!cambiado?.length) continue; // alguien la movió en medio: otra vuelta

      const { error: e2 } = await db.from("inventory_movements").insert({
        variant_id: input.variantId, location_id: locId, type: input.type, quantity: moveQty,
        reference_type: "manual", notes: input.notes || null, created_by: staffId,
      });
      if (e2) return { ok: false, error: `La existencia quedó en ${newQty}, pero no se anotó el movimiento: ${e2.message}` };
      return { ok: true };
    }
    return { ok: false, error: "La existencia cambió varias veces mientras se guardaba; inténtalo de nuevo" };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export type InvRow = {
  variantId: string;
  sku: string;
  productName: string;
  attributesText: string;
  stock: number;
  reserved: number;
};

type RawVariant = {
  id: string;
  sku: string;
  attributes: Record<string, string> | null;
  products: { name: string; deleted_at: string | null } | { name: string; deleted_at: string | null }[] | null;
  stock_levels: { quantity: number; reserved: number; location_id: string }[];
};

export async function loadInventory(db: DB): Promise<InvRow[]> {
  const locId = await mainLocationId(db);
  // Por páginas: el catálogo completo pasa de mil tallas y de un solo tiro
  // PostgREST recorta sin avisar, dejando piezas fuera del conteo.
  const variants = await fetchAll<RawVariant>((from, to) => db
    .from("product_variants")
    .select("id, sku, attributes, products(name, deleted_at), stock_levels(quantity, reserved, location_id)")
    .eq("is_active", true).is("deleted_at", null).order("id").range(from, to));

  return variants
    .map((v): InvRow | null => {
      const prod = Array.isArray(v.products) ? v.products[0] : v.products;
      if (!prod || prod.deleted_at) return null;
      const level = (v.stock_levels ?? []).find((s) => s.location_id === locId);
      return {
        variantId: v.id, sku: v.sku, productName: prod.name,
        attributesText: Object.values(v.attributes ?? {}).join(" · "),
        stock: level?.quantity ?? 0,
        // Piezas comprometidas en apartados y pedidos en línea: siguen contadas
        // pero no se pueden vender, y por eso se muestran aparte.
        reserved: level?.reserved ?? 0,
      };
    })
    .filter((r): r is InvRow => r !== null)
    .sort((a, b) => a.productName.localeCompare(b.productName));
}
