// Correos de seguimiento de perforaciones (cuidados, 1ª semana, 1er mes).
// Se disparan MANUALMENTE desde /admin/perforaciones/[id]. El HTML lo arma
// @turkana/core/piercing-email (el mismo que usa `notify` para la app de
// escritorio); aquí sólo se manda por Resend.
import { piercingEmail, type PiercingEmailData, type PiercingEmailKind } from "@turkana/core/piercing-email";

export type { PiercingEmailData, PiercingEmailKind };

export async function sendPiercingEmail(
  kind: PiercingEmailKind,
  to: string,
  data: PiercingEmailData,
): Promise<{ ok: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key || !key.startsWith("re_") || key === "re_...") {
    return { ok: false, error: "RESEND_API_KEY no configurada en .env.local" };
  }

  const mail = piercingEmail(kind, data);
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM ?? "Turkana Jewelry <onboarding@resend.dev>",
      to,
      subject: mail.subject,
      html: mail.html,
    }),
  });

  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    return { ok: false, error: (body as { message?: string }).message ?? `Resend ${r.status}` };
  }
  return { ok: true };
}
