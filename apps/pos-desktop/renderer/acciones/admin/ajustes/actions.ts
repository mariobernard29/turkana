// Pareja de app/admin/ajustes/actions.ts. El correo de prueba sale por la Edge
// Function `notify`, que es la que tiene la llave de Resend.
import * as aj from "@turkana/core/admin-ajustes";
import { mandarCorreo } from "../../../funciones";
import { db } from "../../../supabase";
import { ctx } from "../../../personal";

export type BusinessSettings = aj.BusinessSettings;

export async function sendTestEmail(email: string): Promise<{ ok: boolean; error?: string; from?: string }> {
  if (!email.trim()) return { ok: false, error: "Ingresa un correo" };
  return mandarCorreo("admin_alert", email.trim(), {
    subject: "Correo de prueba — Turkana Jewelry",
    title: "✅ El sistema de correos funciona",
    inner: `<p style="color:#666;font-size:14px;margin:0">Este es un correo de prueba enviado desde la app de escritorio de Turkana.</p>`,
  });
}
export async function getBusinessSettings() {
  return aj.loadBusinessSettings(db);
}
export async function updateBusinessSettings(input: BusinessSettings) {
  return aj.updateBusinessSettings(ctx(), input);
}
