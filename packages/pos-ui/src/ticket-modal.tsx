"use client";

import { Check, Printer } from "lucide-react";
import type { SaleResult } from "./api";
import { formatMXN } from "@turkana/core/utils";
import { printReceipt } from "./print-direct";
import type { ReceiptData } from "@turkana/core/escpos";
import { methodLabel } from "@turkana/core/payments";

export function TicketModal({
  ticket,
  onClose,
}: {
  ticket: NonNullable<SaleResult["ticket"]>;
  onClose: () => void;
}) {
  const receipt: ReceiptData = {
    docType: "sale",
    orderNumber: ticket.orderNumber,
    items: ticket.items.map((it) => ({ name: it.name, quantity: it.quantity, total_cents: it.total_cents })),
    subtotal: ticket.subtotal, tax: ticket.tax, total: ticket.total, discountCents: ticket.discountCents, payments: ticket.payments,
    cash: ticket.cash,
  };
  const efectivo = ticket.cash && ticket.payments.some((p) => p.method === "cash") ? ticket.cash : null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4">
      <div className="w-full max-w-xs rounded-2xl bg-white p-6">
        <div className="mb-4 flex flex-col items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-green-50 text-green-600">
            <Check className="h-6 w-6" />
          </div>
          <h3 className="text-lg text-ink">Venta realizada</h3>
          <p className="text-xs text-muted">{ticket.orderNumber}</p>
        </div>

        <div className="space-y-1.5 border-y border-dashed border-ink/20 py-3 text-sm">
          {ticket.items.map((it, i) => (
            <div key={i} className="flex justify-between">
              <span className="text-muted">{it.quantity}× {it.name}</span>
              <span className="text-ink">{formatMXN(it.total_cents)}</span>
            </div>
          ))}
        </div>

        <div className="space-y-1 py-3 text-sm">
          {ticket.discountCents > 0 && (
            <div className="flex justify-between text-gold"><span>Descuento</span><span>−{formatMXN(ticket.discountCents)}</span></div>
          )}
          <div className="flex justify-between text-muted"><span>Subtotal</span><span>{formatMXN(ticket.subtotal)}</span></div>
          <div className="flex justify-between text-muted"><span>IVA (16%)</span><span>{formatMXN(ticket.tax)}</span></div>
          <div className="flex justify-between text-base text-ink"><span className="font-serif">Total</span><span className="font-serif">{formatMXN(ticket.total)}</span></div>
          {ticket.payments.map((p, i) => (
            <div key={i} className="flex justify-between pt-1 text-muted"><span>Pago {methodLabel(p.method)}</span><span>{formatMXN(p.amount_cents)}</span></div>
          ))}
          {efectivo && (
            <>
              <div className="flex justify-between pt-2 text-muted"><span>Efectivo recibido</span><span>{formatMXN(efectivo.received)}</span></div>
              <div className="flex justify-between text-base font-medium text-green-700"><span>Cambio</span><span>{formatMXN(efectivo.change)}</span></div>
            </>
          )}
        </div>

        <button
          onClick={() => void printReceipt(receipt)}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-full border border-ink/15 py-3 text-sm text-ink hover:border-gold"
        >
          <Printer className="h-4 w-4" /> Imprimir ticket
        </button>
        <button
          onClick={onClose}
          className="mt-2 w-full rounded-full bg-ink py-3 text-sm uppercase tracking-widest text-cream hover:bg-gold-dark"
        >
          Nueva venta
        </button>
      </div>
    </div>
  );
}
