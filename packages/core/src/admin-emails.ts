// Los correos de administración del punto de venta: el corte de caja y el
// inventario bajo. Aquí sólo se ARMAN (asunto, título y cuerpo); enviarlos es
// cosa de quien llama. La web los manda con Resend desde el servidor
// (lib/admin-alerts.ts); la caja que trabaja con la sesión de la cajera, por la
// Edge Function `notify` (plantilla `admin_alert`), que es donde vive la llave
// de Resend. Así los dos caminos mandan exactamente el mismo correo.
import { formatStore } from "./dates";
import { CASH_NEGATIVE_TYPES, countedPairs, expectedPairs, movementLabel, summaryPairs } from "./cash";
import type { CashCutReport } from "./cash-report";

export type AdminEmail = { subject: string; title: string; inner: string };

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

const row = (l: string, v: string) => `<tr><td style="padding:3px 0;color:#666">${l}</td><td style="padding:3px 0;text-align:right">${v}</td></tr>`;
// Renglón de un CashPair: sangría para desgloses y negritas para la venta del turno.
const pairRow = (p: { label: string; indent?: boolean; strong?: boolean }, v: string) =>
  p.strong
    ? `<tr><td style="padding:3px 0;color:#1a1a1a"><strong>${p.label}</strong></td><td style="padding:3px 0;text-align:right"><strong>${v}</strong></td></tr>`
    : row(p.indent ? `&nbsp;&nbsp;&nbsp;${p.label}` : p.label, v);

// Las etiquetas y el orden salen de lib/cash.ts, los mismos que el ticket impreso.
const KIND_SUFFIX: Record<string, string> = {
  credit: " · fiado",
  layaway: " · apartado liquidado",
  sale: "",
};

export function cashCutEmail(r: CashCutReport): AdminEmail {
  const salesHtml = r.sales.length === 0
    ? `<p style="font-size:13px;color:#999;margin:0">Sin ventas registradas en el lote.</p>`
    : r.sales.map((s) => `
        <div style="border:1px solid #eee;border-radius:8px;padding:10px 12px;margin:0 0 8px">
          <p style="margin:0 0 6px;font-size:13px"><strong>Cuenta ${s.orderNumber}</strong>${KIND_SUFFIX[s.kind] ?? ""}${s.cancelled ? ` <span style="color:#dc2626">· CANCELADA</span>` : ""}</p>
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            ${s.items.map((it) => `<tr><td style="padding:2px 0;color:#555">${it.quantity}× ${it.name}</td><td style="padding:2px 0;text-align:right">${money(it.total_cents)}</td></tr>`).join("")}
            <tr><td style="padding:5px 0 0;font-weight:bold;border-top:1px solid #eee">Total</td><td style="padding:5px 0 0;text-align:right;font-weight:bold;border-top:1px solid #eee">${money(s.totalCents)}</td></tr>
          </table>
        </div>`).join("");

  const movs = r.movements.filter((m) => m.type !== "sale");
  const movsHtml = movs.length === 0
    ? `<p style="font-size:13px;color:#999;margin:0">Sin movimientos de caja.</p>`
    : `<table style="width:100%;border-collapse:collapse;font-size:13px">${movs.map((m) => row(
        movementLabel(m.type, m.method) + (m.notes ? ` <span style="color:#999">· ${m.notes}</span>` : ""),
        (CASH_NEGATIVE_TYPES.includes(m.type) ? "−" : "") + money(m.amountCents),
      )).join("")}</table>`;

  const diffColor = r.difference === 0 ? "#16a34a" : r.difference > 0 ? "#2563eb" : "#dc2626";
  const head = (t: string) => `<p style="margin:16px 0 8px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#a08c6b">${t}</p>`;
  // Venta del día completo: si hubo dos turnos, el total del lote no dice cómo
  // cerró el día. Va resaltado porque NO cuadra con el resto del corte a propósito.
  const dayRow = `<tr>
      <td style="padding:6px 0 2px;font-size:13px"><strong>Venta total del día (todas las cajas)</strong></td>
      <td style="padding:6px 0 2px;font-size:13px;text-align:right"><strong>${money(r.day.totalCents)}</strong>
        <span style="color:#8a8a8a">· ${r.day.orders} venta${r.day.orders === 1 ? "" : "s"}</span></td>
    </tr>`;
  const inner = `
    <p style="margin:0 0 4px;font-size:13px"><strong>Caja:</strong> ${r.registerName} · <strong>Cajero:</strong> ${r.cashier}</p>
    <p style="margin:0 0 4px;font-size:13px"><strong>Lote:</strong> ${r.lote} · <strong>Personas atendidas:</strong> ${r.peopleServed}</p>
    <p style="margin:0 0 16px;font-size:13px"><strong>Apertura:</strong> ${formatStore(r.openedAt)} · <strong>Cierre:</strong> ${r.closedAt ? formatStore(r.closedAt) : "—"}</p>

    ${head(`Ventas del lote (${r.sales.length})`)}
    ${salesHtml}

    ${head("Movimientos de caja")}
    ${movsHtml}

    ${head("Resumen del turno")}
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      ${row("Número de ventas", String(r.sales.length))}
      ${dayRow}
      ${summaryPairs(r.totals).map((p) => pairRow(p, (p.negative ? "−" : "") + money(p.cents))).join("")}
      <tr><td colspan="2" style="padding:8px 0 2px;font-weight:bold">Esperado</td></tr>
      ${expectedPairs(r.totals).map((p) => pairRow(p, money(p.cents))).join("")}
      <tr><td colspan="2" style="padding:8px 0 2px;font-weight:bold">Contado</td></tr>
      ${countedPairs(r.counted).map((p) => row(p.label, money(p.cents))).join("")}
    </table>
    <p style="margin:14px 0 0;font-size:15px;text-align:right"><strong>Diferencia: <span style="color:${diffColor}">${r.difference >= 0 ? "+" : ""}${money(r.difference)}</span></strong></p>`;
  return { subject: `🧾 Corte de caja — ${r.registerName} (${r.difference === 0 ? "cuadró" : "dif. " + money(r.difference)})`, title: "Corte de caja", inner };
}

export type LowStockLine = { name: string; sku: string; qty: number };

export function lowStockEmail(low: LowStockLine[], threshold: number, locationLabel: string): AdminEmail {
  const rows = low.map((l) =>
    `<tr><td style="padding:5px 0">${l.name} <span style="color:#999">(${l.sku})</span></td><td style="padding:5px 0;text-align:right;color:#dc2626;font-weight:bold">${l.qty} pza</td></tr>`).join("");
  const inner = `
    <p style="margin:0 0 8px;font-size:13px">Estos productos llegaron a <strong>${threshold} piezas o menos</strong> en <strong>${locationLabel}</strong>. Considera reabastecer o hacer un traspaso.</p>
    <table style="width:100%;border-collapse:collapse;font-size:13px;border-top:1px solid #eee;border-bottom:1px solid #eee">${rows}</table>`;
  return { subject: `⚠️ Inventario bajo — ${locationLabel} (${low.length})`, title: "Inventario bajo", inner };
}

type VariantInfo = {
  id: string;
  sku: string;
  products: { name: string; track_inventory?: boolean | null } | { name: string; track_inventory?: boolean | null }[] | null;
};

// Cuáles piezas CRUZARON el umbral con esta venta: antes estaban por encima y
// ahora quedaron en él o debajo. Las que ya estaban bajas no se vuelven a avisar.
export function piezasQueBajaron(
  entries: { variantId: string; qty: number }[],
  levels: { variant_id: string; quantity: number; reserved: number }[],
  variants: VariantInfo[],
  threshold: number,
): LowStockLine[] {
  const availMap = new Map(levels.map((l) => [l.variant_id, Math.max(0, l.quantity - l.reserved)]));
  const infoMap = new Map(variants.map((v) => [v.id, v]));
  const low: LowStockLine[] = [];
  for (const e of entries) {
    const info = infoMap.get(e.variantId);
    if (!info) continue;
    const prod = Array.isArray(info.products) ? info.products[0] : info.products;
    if (prod?.track_inventory === false) continue;
    const after = availMap.get(e.variantId) ?? 0;
    const before = after + e.qty;
    if (before > threshold && after <= threshold) low.push({ name: prod?.name ?? info.sku, sku: info.sku, qty: after });
  }
  return low;
}
