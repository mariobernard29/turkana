"use client";

// La puerta de impresión vive en @turkana/pos-ui/print-direct (la comparten el
// POS y los botones de reimpresión del admin). Se configura el POS primero.
import "@/lib/pos-plataforma";

export { printReceipt, type PrintOutcome } from "@turkana/pos-ui/print-direct";
