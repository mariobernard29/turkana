"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail, carrierLabel, carrierTrackUrl, type EmailTemplate } from "@/lib/email";
import {
  cancelSale as coreCancelSale, updateSalePayments as coreUpdateSalePayments,
  updateOrderStatus as coreUpdateOrderStatus, sendOrderEmail as coreSendOrderEmail,
  sendShippingGuide as coreSendShippingGuide, sendDeliveredThankYou as coreSendDeliveredThankYou,
  type EnviarCorreoPedido, type OrderStatus,
} from "@turkana/core/admin-ventas";

// Cancelar una venta y corregir sus formas de pago lo hace la base en una sola
// transacción (0046: pos_sale_cancel / pos_sale_update_payments), igual que la
// caja de escritorio. Con la llave de servicio no hay sesión, así que se le dice
// quién hace el cambio; la base vuelve a comprobar que sea administrador.
const ADMIN_ROLES = ["super_admin", "admin"];

function revalidateSale(orderId: string) {
  revalidatePath("/admin/ventas");
  revalidatePath(`/admin/ventas/${orderId}`);
  revalidatePath("/pos");
}

export async function cancelSale(
  orderId: string,
  reason: string,
): Promise<{ ok: boolean; error?: string; note?: string }> {
  const staff = await requireStaff();
  if (!ADMIN_ROLES.includes(staff.role ?? "")) return { ok: false, error: "Solo administradores pueden hacer este cambio" };
  const res = await coreCancelSale(createAdminClient(), orderId, reason, staff.id);
  if (res.ok) revalidateSale(orderId);
  return res;
}

export async function updateSalePayments(
  orderId: string,
  splits: { method: string; amountCents: number }[],
): Promise<{ ok: boolean; error?: string }> {
  const staff = await requireStaff();
  if (!ADMIN_ROLES.includes(staff.role ?? "")) return { ok: false, error: "Solo administradores pueden hacer este cambio" };
  const res = await coreUpdateSalePayments(createAdminClient(), orderId, splits, staff.id);
  if (res.ok) revalidateSale(orderId);
  return res;
}

// El estado del pedido y los correos al cliente: la lógica vive en
// @turkana/core/admin-ventas (la misma que usa la app de escritorio); aquí se
// manda por Resend.
const enviar: EnviarCorreoPedido = (template, to, d) =>
  sendEmail(template, to, {
    customer_name: d.customer_name,
    order_number: d.order_number,
    ...(d.carrier_key ? { carrier: carrierLabel(d.carrier_key), tracking_url: carrierTrackUrl(d.carrier_key, d.tracking ?? "") } : {}),
    ...(d.tracking ? { tracking: d.tracking } : {}),
  });

async function ctx() {
  const staff = await requireStaff();
  return { db: createAdminClient(), staffId: staff.id };
}

function revalidatePedido(orderId: string) {
  revalidatePath("/admin/ventas");
  revalidatePath(`/admin/ventas/${orderId}`);
}

export async function updateOrderStatus(orderId: string, status: OrderStatus): Promise<{ ok: boolean; error?: string }> {
  const r = await coreUpdateOrderStatus(await ctx(), orderId, status);
  if (r.ok) revalidatePedido(orderId);
  return r;
}

export async function sendOrderEmail(orderId: string, template: EmailTemplate): Promise<{ ok: boolean; error?: string }> {
  return coreSendOrderEmail(await ctx(), orderId, template, enviar);
}

export async function sendShippingGuide(orderId: string, carrier: string, tracking: string): Promise<{ ok: boolean; error?: string }> {
  const r = await coreSendShippingGuide(await ctx(), orderId, carrier, tracking, enviar);
  if (r.ok) revalidatePedido(orderId);
  return r;
}

export async function sendDeliveredThankYou(orderId: string): Promise<{ ok: boolean; error?: string }> {
  const r = await coreSendDeliveredThankYou(await ctx(), orderId, enviar);
  if (r.ok) revalidatePedido(orderId);
  return r;
}
