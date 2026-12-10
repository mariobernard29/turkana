// Pareja de app/admin/perforaciones/actions.ts para la caja de escritorio: la
// misma lógica de core con la sesión de quien entró. El correo de seguimiento
// usa la llave de Resend, que sólo vive en el servidor: por ahora se manda desde
// el panel web (WhatsApp sí funciona aquí).
import * as p from "@turkana/core/admin-perforaciones";
import { ctx } from "../../../personal";

export type PiercingInput = p.PiercingInput;

export async function savePiercing(input: PiercingInput) {
  return p.savePiercing(ctx(), input);
}
export async function sendFollowUpEmail(_id: string, _kind: p.PiercingKind) {
  return { ok: false, error: "El correo de seguimiento todavía se manda desde el panel web. Por WhatsApp sí se puede desde aquí." };
}
export async function markFollowUpWhatsapp(id: string, kind: p.PiercingKind) {
  return p.markFollowUpWhatsapp(ctx(), id, kind);
}
export async function deletePiercing(id: string) {
  return p.deletePiercing(ctx(), id);
}
