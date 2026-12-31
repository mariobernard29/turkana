"use server";

import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import * as aj from "@turkana/core/admin-ajustes";

export async function sendTestEmail(email: string): Promise<{ ok: boolean; error?: string; from?: string }> {
  await requireStaff();
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM ?? "Turkana Jewelry <onboarding@resend.dev>";
  if (!key || !key.startsWith("re_")) return { ok: false, error: "RESEND_API_KEY no está configurada en .env.local" };
  if (!email.trim()) return { ok: false, error: "Ingresa un correo" };

  const html = `
  <div style="background:#faf8f5;padding:40px 0;font-family:Helvetica,Arial,sans-serif;color:#2b2b2b">
    <div style="max-width:520px;margin:0 auto;background:#fff;padding:40px 32px;text-align:center">
      <h1 style="font-family:Georgia,serif;font-weight:400;font-size:24px;letter-spacing:2px;margin:0 0 4px">TURKANA</h1>
      <p style="color:#a08c6b;font-size:11px;letter-spacing:3px;margin:0 0 24px">JEWELRY</p>
      <h2 style="font-family:Georgia,serif;font-weight:400;font-size:20px;margin:0 0 12px">✅ El sistema de correos funciona</h2>
      <p style="color:#666;font-size:14px;margin:0">Este es un correo de prueba enviado desde el panel de administración de Turkana.</p>
    </div>
  </div>`;

  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: email.trim(), subject: "Correo de prueba — Turkana Jewelry", html }),
    });
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      return { ok: false, error: (body as { message?: string }).message ?? `Resend respondió ${r.status}`, from };
    }
    return { ok: true, from };
  } catch (e) {
    return { ok: false, error: String(e), from };
  }
}

// ── Parámetros del negocio (envíos / caja / alertas) ───────────────────────────
// La lógica vive en @turkana/core/admin-ajustes (la comparte la caja de
// escritorio). Sólo el correo de prueba es de aquí: usa la llave de Resend.
export type BusinessSettings = aj.BusinessSettings;

export async function getBusinessSettings(): Promise<BusinessSettings> {
  await requireStaff();
  return aj.loadBusinessSettings(createAdminClient());
}

export async function updateBusinessSettings(input: BusinessSettings): Promise<{ ok: boolean; error?: string }> {
  const staff = await requireStaff();
  const r = await aj.updateBusinessSettings({ db: createAdminClient(), staffId: staff.id, role: staff.role }, input);
  if (r.ok) {
    revalidatePath("/admin/ajustes");
    revalidatePath("/admin");
    revalidatePath("/pos");
    revalidatePath("/checkout");
  }
  return r;
}
