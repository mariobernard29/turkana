// Pareja de app/admin/ventas/actions.ts para la caja de escritorio. Cancelar y
// corregir pagos los hace la base (0046) con la sesión de quien entró; los
// correos al cliente usan la llave de Resend y por ahora siguen en la web.
import * as v from "@turkana/core/admin-ventas";
import { db } from "../../../supabase";

export async function cancelSale(orderId: string, reason: string) {
  return v.cancelSale(db, orderId, reason);
}
export async function updateSalePayments(orderId: string, splits: { method: string; amountCents: number }[]) {
  return v.updateSalePayments(db, orderId, splits);
}
