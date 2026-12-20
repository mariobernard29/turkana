// GENERADO por scripts/copiar-a-funciones.mjs desde packages/core/src/piercing-email.ts.
// No lo edites aquí.
// Correos de seguimiento de perforaciones (cuidados, 1ª semana, 1er mes), en
// HTML. Sólo los arma: los manda la web (Resend, lib/piercing-email.ts) o la
// Edge Function `notify` (para la app de escritorio), con el mismo resultado.
// La redacción vive en piercing-content.ts, que comparte con WhatsApp.
import { STORE } from "./business.ts";
import {
  SUBJECTS,
  TITLES,
  fichaRows,
  piercingBlocks,
  type Block,
  type PiercingEmailData,
  type PiercingEmailKind,
} from "./piercing-content.ts";

export type { PiercingEmailData, PiercingEmailKind };

const WHATSAPP =
  "https://wa.me/526682410761?text=" +
  encodeURIComponent("¡Hola Turkana! ✨ Tengo una duda sobre mi perforación 👂");

// *negrita* y saltos de línea, tal como vienen del contenido compartido.
function inline(text: string) {
  return text
    .replace(/\*([^*]+)\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br/>");
}

function layout(title: string, inner: string) {
  return `
  <div style="background:#faf8f5;padding:48px 0;font-family:Helvetica,Arial,sans-serif;color:#2b2b2b">
    <div style="max-width:560px;margin:0 auto;background:#fff;padding:48px 40px">
      <h1 style="font-family:Georgia,serif;font-weight:400;font-size:26px;letter-spacing:2px;text-align:center;margin:0 0 4px">TURKANA</h1>
      <p style="text-align:center;color:#a08c6b;font-size:11px;letter-spacing:3px;margin:0 0 32px">JEWELRY</p>
      <h2 style="font-family:Georgia,serif;font-weight:400;font-size:20px;margin:0 0 16px">${title}</h2>
      ${inner}
      <p style="text-align:center;margin:28px 0 0">
        <a href="${WHATSAPP}" style="display:inline-block;background:#2b2b2b;color:#faf8f5;text-decoration:none;padding:12px 28px;border-radius:999px;font-size:13px;letter-spacing:2px;text-transform:uppercase">Escríbenos por WhatsApp</a>
      </p>
      <hr style="border:none;border-top:1px solid #eee;margin:32px 0"/>
      <p style="font-size:12px;color:#999;text-align:center;line-height:1.6">
        Turkana Jewelry · ${STORE.addressLines.join(" · ")}<br/>
        Tel. ${STORE.phone} · ${STORE.instagram}
      </p>
    </div>
  </div>`;
}

// Recuadro con los datos de la perforación, va en los tres correos.
function ficha(d: PiercingEmailData) {
  const rows = fichaRows(d)
    .map(
      (r) =>
        `<tr><td style="padding:8px 0;color:#666">${r.label}</td><td style="padding:8px 0;text-align:right">${r.value}</td></tr>`,
    )
    .join("");
  return `
  <table style="width:100%;border-collapse:collapse;font-size:14px;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
    ${rows}
  </table>`;
}

function renderBlock(b: Block, d: PiercingEmailData): string {
  switch (b.t) {
    case "p":
      return `<p style="font-size:14px;line-height:1.6">${inline(b.text)}</p>`;
    case "note":
      return `<p style="font-size:14px;line-height:1.6;background:#faf8f5;border-left:3px solid #a08c6b;padding:12px 16px;margin:16px 0">${inline(b.text)}</p>`;
    case "ficha":
      return ficha(d);
    case "ul": {
      const items = b.items
        .map((i) => `<li style="margin:0 0 10px;line-height:1.55">${inline(i)}</li>`)
        .join("");
      return `<ul style="padding-left:20px;margin:16px 0;font-size:14px">${items}</ul>`;
    }
  }
}

/** El correo de seguimiento, listo para mandar: asunto y HTML. */
export function piercingEmail(kind: PiercingEmailKind, d: PiercingEmailData): { subject: string; html: string } {
  const inner = piercingBlocks(kind, d).map((b) => renderBlock(b, d)).join("\n");
  return { subject: SUBJECTS[kind], html: layout(TITLES[kind], inner) };
}
