// Los comprobantes de apartados, abonos, entregas y cambios.
//
// Antes los armaba cada server action por su cuenta. Ahora los arman las dos
// puertas de la caja (las server actions y pos-client) con estas mismas
// funciones, así que el papel que recibe la clienta es idéntico venga por donde
// venga la operación. Reciben datos ya resueltos; no leen la base.
import { money, type ReceiptData } from "./escpos";
import { formatStoreDate } from "./dates";
import { methodLabel } from "./payments";

type Linea = { name: string; quantity: number; total_cents: number };

// ── Apartado nuevo: comprobante de la clienta + talón para la pieza ─────────
export function comprobanteApartado(d: {
  folio: string;
  createdAt: string;
  lines: Linea[];
  total: number;
  anticipo: number;
  method: string;
  dueDate?: string | null;
  customerName: string;
  customerPhone?: string | null;
  attendedBy?: string;
}): ReceiptData {
  const saldo = d.total - d.anticipo;
  const fecha = formatStoreDate(d.createdAt);
  const vence = d.dueDate ? formatStoreDate(d.dueDate) : "Sin fecha límite";
  const piezas = d.lines.map((li) => `${li.quantity}× ${li.name}`).join(" · ");
  return {
    docType: "apartado",
    orderNumber: d.folio,
    attendedBy: d.attendedBy,
    dateIso: d.createdAt,
    items: d.lines.map((li) => ({ name: li.name, quantity: li.quantity, total_cents: li.total_cents })),
    subtotal: 0, tax: 0,
    total: saldo, // el cuadro grande muestra el SALDO que queda por pagar
    payments: d.anticipo > 0 ? [{ method: d.method, amount_cents: d.anticipo }] : [],
    meta: [
      { label: "Cliente", value: d.customerName },
      ...(d.customerPhone ? [{ label: "Teléfono", value: d.customerPhone }] : []),
      { label: "Vence", value: vence },
    ],
    sections: [{
      title: "Estado del apartado",
      rows: [
        { label: "Total del apartado", value: money(d.total) },
        { label: "Anticipo recibido", value: money(d.anticipo) },
        { label: "Saldo pendiente", value: money(saldo), strong: true },
      ],
    }],
    stub: {
      title: "APARTADO",
      subtitle: "NO VENDER",
      rows: [
        { label: "Folio", value: d.folio, strong: true },
        { label: "Cliente", value: d.customerName },
        ...(d.customerPhone ? [{ label: "Teléfono", value: d.customerPhone }] : []),
        { label: "Apartado el", value: fecha },
        { label: "Vence", value: vence },
        { label: "Saldo", value: money(saldo) },
        { label: "Atendió", value: d.attendedBy ?? "" },
        { label: piezas },
      ],
    },
  };
}

// ── Abono a un apartado ─────────────────────────────────────────────────────
export function comprobanteAbonoApartado(d: {
  folio: string;
  applied: number;
  method: string;
  customerName: string;
  total: number;
  paid: number;
  remaining: number;
  dueDate?: string | null;
  attendedBy?: string;
}): ReceiptData {
  return {
    docType: "abono",
    orderNumber: d.folio,
    attendedBy: d.attendedBy,
    items: [{ name: `Abono de apartado · ${d.customerName}`, quantity: 1, total_cents: d.applied }],
    subtotal: 0, tax: 0, total: d.applied, method: d.method,
    meta: [{ label: "Cliente", value: d.customerName }],
    sections: [{
      title: "Estado del apartado",
      rows: [
        { label: "Total", value: money(d.total) },
        { label: "Abonado", value: money(d.paid) },
        { label: "Saldo pendiente", value: money(d.remaining), strong: true },
        ...(d.dueDate ? [{ label: "Vence", value: d.dueDate }] : []),
      ],
    }],
  };
}

// ── Entrega de un apartado liquidado ────────────────────────────────────────
export function comprobanteEntrega(d: {
  orderNumber: string;
  lines: Linea[];
  subtotal: number;
  tax: number;
  total: number;
  attendedBy?: string;
}): ReceiptData {
  return {
    docType: "sale",
    orderNumber: d.orderNumber,
    attendedBy: d.attendedBy,
    items: d.lines.map((it) => ({ name: it.name, quantity: it.quantity, total_cents: it.total_cents })),
    subtotal: d.subtotal, tax: d.tax, total: d.total,
    payments: [{ method: "layaway", amount_cents: d.total }],
    sections: [{ title: "Apartado", rows: [{ label: `Liquidado en abonos previos (${methodLabel("layaway")})` }] }],
  };
}

// ── Abono a una cuenta de crédito ───────────────────────────────────────────
export function comprobanteAbonoCredito(d: {
  accountId: string;
  applied: number;
  method: string;
  customerName: string;
  limit: number;
  balance: number;
  attendedBy?: string;
}): ReceiptData {
  return {
    docType: "abono",
    orderNumber: `CREDITO ${d.accountId.slice(0, 8)}`,
    attendedBy: d.attendedBy,
    items: [{ name: `Abono a crédito · ${d.customerName}`, quantity: 1, total_cents: d.applied }],
    subtotal: 0, tax: 0, total: d.applied, method: d.method,
    meta: [{ label: "Cliente", value: d.customerName }],
    sections: [{
      title: "Estado de la cuenta",
      rows: [
        { label: "Límite", value: money(d.limit) },
        { label: "Saldo por cobrar", value: money(d.balance), strong: true },
      ],
    }],
  };
}

// ── Cambio de pieza ─────────────────────────────────────────────────────────
// Devuelve la forma corta (`Comprobante`) que ya usan resguardo, gasto y precorte.
export function comprobanteCambio(difference: number, method: string, attendedBy?: string) {
  return {
    orderNumber: "CAMBIO", docType: "cambio" as const, attendedBy,
    items: [{ name: difference >= 0 ? "Diferencia a cobrar" : "Diferencia a reembolsar", quantity: 1, total_cents: Math.abs(difference) }],
    subtotal: Math.abs(difference), tax: 0, total: Math.abs(difference), method,
  };
}
