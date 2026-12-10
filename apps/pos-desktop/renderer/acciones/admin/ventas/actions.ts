// Pareja de app/admin/ventas/actions.ts para la caja de escritorio. Cancelar y
// corregir pagos los hace la base (0046) con la sesión de quien entró. El estado
// de los pedidos en línea y los correos al cliente usan la misma lógica de core
// que la web; el correo sale por la Edge Function `notify` (las plantillas
// order_* son las mismas que manda la web).
import * as v from "@turkana/core/admin-ventas";
import { db } from "../../../supabase";
import { ctx } from "../../../personal";
import { mandarCorreo } from "../../../funciones";

const enviar: v.EnviarCorreoPedido = (template, to, data) => mandarCorreo(template, to, data);

export async function cancelSale(orderId: string, reason: string) {
  return v.cancelSale(db, orderId, reason);
}
export async function updateSalePayments(orderId: string, splits: { method: string; amountCents: number }[]) {
  return v.updateSalePayments(db, orderId, splits);
}
export async function updateOrderStatus(orderId: string, status: v.OrderStatus) {
  return v.updateOrderStatus(ctx(), orderId, status);
}
export async function sendOrderEmail(orderId: string, template: v.OrderEmailTemplate) {
  return v.sendOrderEmail(ctx(), orderId, template, enviar);
}
export async function sendShippingGuide(orderId: string, carrier: string, tracking: string) {
  return v.sendShippingGuide(ctx(), orderId, carrier, tracking, enviar);
}
export async function sendDeliveredThankYou(orderId: string) {
  return v.sendDeliveredThankYou(ctx(), orderId, enviar);
}
