// Pareja de app/admin/ajustes/actions.ts. El correo de prueba usa la llave de
// Resend, que sólo vive en el servidor: se hace desde el panel web.
import * as aj from "@turkana/core/admin-ajustes";
import { db } from "../../../supabase";
import { ctx } from "../../../personal";

export type BusinessSettings = aj.BusinessSettings;

export async function sendTestEmail(_email: string): Promise<{ ok: boolean; error?: string; from?: string }> {
  return { ok: false, error: "El correo de prueba se manda desde el panel web: la llave de Resend sólo vive en el servidor." };
}
export async function getBusinessSettings() {
  return aj.loadBusinessSettings(db);
}
export async function updateBusinessSettings(input: BusinessSettings) {
  return aj.updateBusinessSettings(ctx(), input);
}
