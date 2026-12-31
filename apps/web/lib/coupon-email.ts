// Correo de cupón Turkana Rewards. El HTML lo arma @turkana/core/coupon-email (el
// mismo que usa `notify` para la app de escritorio); aquí sólo se manda.
import { couponEmail, type CouponEmailData } from "@turkana/core/coupon-email";

export type { CouponEmailData };

export async function sendCouponEmail(to: string, name: string, d: CouponEmailData): Promise<{ ok: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key || !key.startsWith("re_")) return { ok: false, error: "RESEND_API_KEY no configurada" };

  const mail = couponEmail(name, d);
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
