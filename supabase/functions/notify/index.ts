// notify · el único que manda correos
//
// POR QUÉ ES OBLIGATORIA
// `RESEND_API_KEY` es una llave que manda correos desde el dominio de la
// joyería. Hoy vive en Vercel, donde sólo corre código nuestro. Después vive en
// la PC del mostrador... y ahí no puede vivir: una llave en el disco de una
// computadora de tienda es una llave para mandar correos con la cara de Turkana
// a quien sea. Así que se queda como secret de Supabase y los correos salen de
// aquí.
//
// EL REPARTO: esta función ARMA Y MANDA; quien llama JUNTA LOS DATOS
// Las plantillas de clienta (las cinco del pedido) se arman aquí: quien llama
// manda el folio y el nombre, y el formato —tipografía, colores, pie— es de esta
// función. Así el correo se ve igual venga de Vercel, de Electron o del iPad, y
// cambiarlo es cambiar un archivo.
//
// Los seguimientos de perforación (`piercing_followup`) y el cupón de Rewards
// (`rewards_coupon`) también se arman aquí, con el MISMO código que usa la web
// (copiado de packages/core: piercing-email, coupon-email). Así el correo que
// manda la app de escritorio es idéntico al del panel web.
//
// `admin_alert` va al revés: quien llama manda el asunto, el título y el cuerpo
// ya armados. Es a propósito. El correo del corte de caja se construye a partir
// de `computeCashTotals()` y de los renglones del turno, que son lógica pura que
// ya vive en `packages/core` y que Electron también necesita para IMPRIMIR el
// mismo corte. Duplicar ese armado aquí, en otro lenguaje, es exactamente la
// divergencia que el plan quiere evitar: un día el ticket impreso y el correo
// dirían cosas distintas. De esta función es la marca y el envío; del que llama,
// los números.
//
// AUTENTICACIÓN
// `verify_jwt = true`. Pasa el personal (ver _shared/staff.ts) o un servidor con
// la llave de servicio, que hace falta porque el webhook de Stripe se queda en
// Vercel y manda la confirmación de pago sin que haya ninguna cajera de por
// medio.
//
// Que el token sea válido NO alcanza: cada clienta de Rewards es `authenticated`
// igual, y esto manda correos con el dominio de la joyería. Sin esta puerta
// sería un servidor de correo abierto con la marca de la tienda adentro.
import { adminClient } from "../_shared/db.ts";
import { esServiceRole, quienLlama } from "../_shared/staff.ts";
import { handleOptions, json } from "../_shared/cors.ts";
import { piercingEmail } from "../_shared/piercing-email.ts";
import { couponEmail } from "../_shared/coupon-email.ts";
import { sanitizeSpots } from "../_shared/piercings.ts";

// ── Paqueterías ──────────────────────────────────────────────────────────────
// Las mismas de lib/email.ts. Viven aquí porque el enlace de rastreo es parte
// del correo, no del dato que se guarda.
const PAQUETERIAS: Record<string, { label: string; trackUrl?: (n: string) => string }> = {
  dhl: { label: "DHL", trackUrl: (n) => `https://www.dhl.com/mx-es/home/tracking.html?tracking-id=${encodeURIComponent(n)}` },
  fedex: { label: "FedEx", trackUrl: (n) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}` },
  estafeta: { label: "Estafeta", trackUrl: (n) => `https://www.estafeta.com/Herramientas/Rastreo?guias=${encodeURIComponent(n)}` },
  paquetexpress: { label: "Paquetexpress", trackUrl: (n) => `https://www.paquetexpress.com.mx/rastreo?guia=${encodeURIComponent(n)}` },
  redpack: { label: "Redpack", trackUrl: (n) => `https://www.redpack.com.mx/es/rastreo/?guias=${encodeURIComponent(n)}` },
  ups: { label: "UPS", trackUrl: (n) => `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}` },
  correos: { label: "Correos de México", trackUrl: (n) => `https://www.correosdemexico.gob.mx/SSLServicios/SeguimientoEnvio/Seguimiento.aspx?guia=${encodeURIComponent(n)}` },
  noventa9: { label: "99minutos", trackUrl: (n) => `https://99minutos.com/rastreo?tracking=${encodeURIComponent(n)}` },
  otra: { label: "Otra paquetería" },
};

const ASUNTOS: Record<string, string> = {
  order_placed: "Recibimos tu compra — Turkana Jewelry",
  payment_confirmed: "Tu pago fue confirmado — Turkana Jewelry",
  order_prepared: "Tu pedido está listo — Turkana Jewelry",
  order_shipped: "Tu pedido va en camino — Turkana Jewelry",
  order_delivered: "¡Gracias por tu compra! — Turkana Jewelry",
};

// El nombre de la clienta lo escribió ella misma en el checkout. Hoy entra tal
// cual al HTML del correo; aquí se escapa. No es un hueco grave —el correo lo
// recibe ella misma—, pero un nombre con `<` rompía el correo y no cuesta nada
// evitarlo.
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function layout(title: string, inner: string, publico: "clienta" | "admin") {
  const subtitulo = publico === "clienta" ? "JEWELRY" : "PANEL DE ADMINISTRACIÓN";
  const pie = publico === "clienta"
    ? "Turkana Jewelry · Plaza Alcazar Business Park · Los Mochis, Sinaloa"
    : "Alerta automática de Turkana Jewelry.";
  return `
  <div style="background:#faf8f5;padding:40px 0;font-family:Helvetica,Arial,sans-serif;color:#2b2b2b">
    <div style="max-width:600px;margin:0 auto;background:#fff;padding:36px 32px">
      <h1 style="font-family:Georgia,serif;font-weight:400;font-size:22px;letter-spacing:2px;margin:0 0 2px">TURKANA</h1>
      <p style="color:#a08c6b;font-size:10px;letter-spacing:3px;margin:0 0 24px">${subtitulo}</p>
      <h2 style="font-family:Georgia,serif;font-weight:400;font-size:19px;margin:0 0 16px">${title}</h2>
      ${inner}
      <hr style="border:none;border-top:1px solid #eee;margin:24px 0"/>
      <p style="font-size:11px;color:#999;margin:0">${pie}</p>
    </div>
  </div>`;
}

type Datos = Record<string, unknown>;

function render(template: string, d: Datos): { subject: string; html: string } | null {
  const nombre = esc(d.customer_name);
  const folio = esc(d.order_number);

  switch (template) {
    case "order_placed":
      return { subject: ASUNTOS[template], html: layout("Gracias por tu compra",
        `<p>Hola ${nombre}, recibimos tu pedido <strong>${folio}</strong>. Te avisaremos cuando confirmemos el pago.</p>`,
        "clienta") };

    case "payment_confirmed":
      return { subject: ASUNTOS[template], html: layout("Pago confirmado",
        `<p>Hola ${nombre}, confirmamos el pago de tu pedido <strong>${folio}</strong>. Pronto comenzaremos a prepararlo con todo el cuidado que merece.</p>`,
        "clienta") };

    case "order_prepared":
      return { subject: ASUNTOS[template], html: layout("Tu pedido está listo",
        `<p>Hola ${nombre}, tu pedido <strong>${folio}</strong> ya está preparado y empacado.</p>`,
        "clienta") };

    case "order_shipped": {
      const guia = String(d.tracking ?? "").trim();
      const clave = String(d.carrier_key ?? "").trim();
      const paqueteria = esc(d.carrier ?? PAQUETERIAS[clave]?.label ?? clave);
      // El enlace se arma aquí si quien llama no lo manda ya hecho.
      const url = String(d.tracking_url ?? (guia && clave ? PAQUETERIAS[clave]?.trackUrl?.(guia) ?? "" : ""));
      const boton = url
        ? `<p style="text-align:center;margin:24px 0"><a href="${esc(url)}" style="display:inline-block;background:#2b2b2b;color:#faf8f5;text-decoration:none;padding:12px 28px;border-radius:999px;font-size:13px;letter-spacing:2px;text-transform:uppercase">Rastrear mi pedido</a></p>`
        : "";
      return { subject: ASUNTOS[template], html: layout("Tu pedido va en camino",
        `<p>Hola ${nombre}, tu pedido <strong>${folio}</strong> fue enviado. 🚚</p>
         <table style="width:100%;border-collapse:collapse;font-size:14px;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
           ${paqueteria ? `<tr><td style="padding:8px 0;color:#666">Paquetería</td><td style="padding:8px 0;text-align:right">${paqueteria}</td></tr>` : ""}
           ${guia ? `<tr><td style="padding:8px 0;color:#666">Número de guía</td><td style="padding:8px 0;text-align:right;font-family:monospace">${esc(guia)}</td></tr>` : ""}
         </table>
         ${boton}
         <p style="font-size:12px;color:#999">El rastreo puede tardar unas horas en mostrar movimientos.</p>`,
        "clienta") };
    }

    case "order_delivered":
      return { subject: ASUNTOS[template], html: layout("¡Gracias por tu compra!",
        `<p>Hola ${nombre}, nos da mucho gusto que tu pedido <strong>${folio}</strong> haya llegado a tus manos. ✨</p>
         <p>Esperamos que tu pieza Turkana te acompañe en muchos momentos especiales. Si te encantó, nos encantaría verte de nuevo.</p>
         <p style="margin-top:16px">Con cariño,<br/>El equipo de Turkana Jewelry.</p>`,
        "clienta") };

    case "piercing_followup": {
      const kind = String(d.kind ?? "");
      if (kind !== "care" && kind !== "week" && kind !== "month") return null;
      const fecha = String(d.performed_at ?? "");
      if (!/^\d{4}-\d{2}-\d{2}/.test(fecha)) return null;
      return piercingEmail(kind, {
        customerName: esc(d.customer_name),
        performedAt: fecha,
        spots: sanitizeSpots(Array.isArray(d.spots) ? d.spots.map(String) : []),
      });
    }

    case "rewards_coupon": {
      const tipo = d.type === "product" ? "product" : "order";
      const clase = d.discount_kind === "amount" ? "amount" : "percent";
      const valor = Number(d.discount_value);
      if (!d.code || !Number.isFinite(valor)) return null;
      const foto = String(d.product_image ?? "");
      return couponEmail(esc(d.name), {
        code: esc(d.code),
        type: tipo,
        discountKind: clase,
        discountValue: valor,
        productName: d.product_name ? esc(d.product_name) : null,
        // Sólo fotos del propio Storage: el enlace va dentro de un <img>.
        productImage: /^https:\/\/[\w.-]+\.supabase\.co\/storage\//.test(foto) ? esc(foto) : null,
      });
    }

    case "admin_alert": {
      // Quien llama manda el cuerpo ya armado. Va sin escapar porque ES HTML a
      // propósito —tablas de corte, listas de piezas— y porque sólo el personal
      // o un servidor nuestro llega hasta aquí. Nada de esto sale hacia una
      // clienta: el destinatario es el correo de administración.
      const title = String(d.title ?? "Aviso");
      const inner = String(d.inner ?? "");
      return { subject: String(d.subject ?? "Turkana Jewelry"), html: layout(title, inner, "admin") };
    }

    default:
      return null;
  }
}

/** Correos guardados en una clave de ajustes, separados por coma. */
async function correosDeAjuste(...claves: string[]): Promise<string[]> {
  try {
    const db = adminClient();
    const { data } = await db.from("app_settings").select("value").in("key", claves);
    return ((data as { value: string | null }[] | null) ?? [])
      .flatMap((r) => String(r.value ?? "").split(","))
      .map((e) => e.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

const correosDeAdmin = () => correosDeAjuste("admin_alert_email");

// `admin_alert` lleva el HTML que manda quien llama, sin escapar. Si además
// pudiera elegir CUALQUIER destinatario, una sesión de personal robada serviría
// para mandar correos con el dominio de la tienda a quien sea. Por eso, cuando
// llama el personal, sólo puede ir a los correos que la tienda ya guardó en
// Ajustes: los de administración y el del reporte de asistencia. Un servidor
// nuestro (con la llave de servicio) no tiene este límite.
const correosPermitidos = async () =>
  new Set((await correosDeAjuste("admin_alert_email", "attendance_report_email")).map((e) => e.toLowerCase()));

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;

  try {
    const servidor = esServiceRole(req);
    const staff = servidor ? null : await quienLlama(req);
    if (!servidor && !staff) return json({ ok: false, error: "Sin permisos de personal" }, 403);

    const { template, to, data } = await req.json().catch(() => ({}));
    if (!template) return json({ ok: false, error: "Falta `template`" }, 400);

    const armado = render(String(template), (data ?? {}) as Datos);
    if (!armado) return json({ ok: false, error: `Plantilla desconocida o datos incompletos: ${template}` }, 400);

    // Sin destinatario, una alerta de administración va al correo configurado en
    // los ajustes: es el que la tienda ya mantiene, y quien llama no tiene por
    // qué conocerlo.
    let destinos = (Array.isArray(to) ? to : to ? [to] : [])
      .map((e: unknown) => String(e).trim()).filter(Boolean);
    if (!destinos.length && template === "admin_alert") destinos = await correosDeAdmin();
    if (!destinos.length) return json({ ok: false, error: "Sin destinatario" }, 400);

    if (template === "admin_alert" && !servidor) {
      const permitidos = await correosPermitidos();
      const fuera = destinos.filter((e: string) => !permitidos.has(e.toLowerCase()));
      if (fuera.length) {
        return json({
          ok: false,
          error: `${fuera.join(", ")} no está en los correos de administración. Guárdalo primero en Ajustes → Negocio.`,
        }, 403);
      }
    }

    const key = Deno.env.get("RESEND_API_KEY");
    if (!key || !key.startsWith("re_")) {
      console.error("[notify] RESEND_API_KEY no configurada");
      return json({ ok: false, error: "Correo no configurado" }, 503);
    }

    const adjuntos = Array.isArray(data?.attachments) ? data.attachments : null;

    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: Deno.env.get("EMAIL_FROM") ?? "Turkana Jewelry <onboarding@resend.dev>",
        to: destinos,
        subject: armado.subject,
        html: armado.html,
        ...(adjuntos?.length ? { attachments: adjuntos } : {}),
      }),
    });

    if (!r.ok) {
      const cuerpo = await r.json().catch(() => ({}));
      const msg = (cuerpo as { message?: string }).message ?? `Resend ${r.status}`;
      console.error(`[notify] Resend rechazó el correo a ${destinos.join(", ")}:`, msg);
      return json({ ok: false, error: msg }, 502);
    }

    const { id } = await r.json().catch(() => ({ id: null }));
    console.log(`[notify] ${template} → ${destinos.join(", ")}`);
    return json({ ok: true, id });
  } catch (e) {
    console.error("[notify]", e);
    return json({ ok: false, error: String(e) }, 500);
  }
});
