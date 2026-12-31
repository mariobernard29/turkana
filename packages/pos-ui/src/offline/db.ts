// Base local para el POS offline-first: el catálogo en caché y la cola (outbox)
// de ventas hechas sin conexión. En el navegador es IndexedDB (Dexie); si la
// app puso su propio almacén (Electron: SQLite en el proceso principal), cada
// función de abajo se lo pasa a él.
import Dexie, { type Table } from "dexie";

export type { CachedSize, CachedProduct, OutboxOp } from "./tipos";
import type { CachedProduct, OutboxOp } from "./tipos";
import { almacenDeLaApp } from "../plataforma";

class PosDB extends Dexie {
  products!: Table<CachedProduct, string>;
  outbox!: Table<OutboxOp, string>;

  constructor() {
    super("turkana_pos");
    this.version(1).stores({
      variants: "variantId, sku, name",
      outbox: "clientOpId, status",
    });
    this.version(2).stores({
      variants: null, // se reemplaza por products
      products: "productId, sku, name",
      outbox: "clientOpId, status",
    });
  }
}

let _db: PosDB | null = null;
function db(): PosDB {
  if (!_db) _db = new PosDB();
  return _db;
}

// ── Catálogo en caché ────────────────────────────────────────────────────────
export async function cacheProducts(ps: CachedProduct[]) {
  const a = almacenDeLaApp(); if (a) return a.cacheProducts(ps);
  const d = db();
  await d.transaction("rw", d.products, async () => {
    await d.products.clear();
    await d.products.bulkPut(ps);
  });
}

export async function getCachedProducts(): Promise<CachedProduct[]> {
  const a = almacenDeLaApp(); if (a) return a.getCachedProducts();
  return db().products.toArray();
}

// ── Outbox de ventas offline ─────────────────────────────────────────────────
export async function enqueueSale(op: Omit<OutboxOp, "status">) {
  const a = almacenDeLaApp();
  if (a) await a.enqueueSale({ ...op, status: "pending" });
  else await db().outbox.put({ ...op, status: "pending" });
  window.dispatchEvent(new Event("turkana-outbox"));
}

export async function getPendingOps(): Promise<OutboxOp[]> {
  const a = almacenDeLaApp(); if (a) return a.getPendingOps();
  return db().outbox.where("status").anyOf("pending", "error").toArray();
}

export async function markOp(clientOpId: string, status: OutboxOp["status"], error?: string) {
  const a = almacenDeLaApp();
  if (a) await a.markOp(clientOpId, status, error);
  else await db().outbox.update(clientOpId, { status, error });
  window.dispatchEvent(new Event("turkana-outbox"));
}

export async function statusCounts(): Promise<{ pending: number; conflict: number }> {
  const a = almacenDeLaApp(); if (a) return a.statusCounts();
  const d = db();
  const pending = await d.outbox.where("status").anyOf("pending", "error").count();
  const conflict = await d.outbox.where("status").equals("conflict").count();
  return { pending, conflict };
}
