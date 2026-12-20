// Los tipos del catálogo en caché y de la cola de ventas sin conexión.
// Aparte de db.ts para que plataforma.tsx los use sin cargar Dexie.
import type { PaymentMethod } from "@turkana/core/payments";
import type { CashTendered } from "@turkana/core/receipt-layout";

export type CachedSize = { variantId: string; talla: string; priceCents: number; stock: number; lowThreshold: number };
export type CachedProduct = {
  productId: string;
  name: string;
  sku: string;
  image: string | null;
  categoryId: string | null;
  sizes: CachedSize[];
};

export type OutboxOp = {
  clientOpId: string;
  sessionId: string;
  items: { variantId: string; qty: number }[];
  services?: { concept: string; description?: string; amountCents: number }[];
  payments: { method: PaymentMethod; amountCents: number }[];
  customerId?: string;
  discount?: { cents: number; authorizedBy?: string; concept?: string };
  createdAtIso: string;
  cash?: CashTendered; // efectivo recibido y cambio, para la reimpresión
  status: "pending" | "synced" | "conflict" | "error";
  error?: string;
};
