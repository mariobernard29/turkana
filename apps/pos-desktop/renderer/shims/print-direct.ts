// La web importa la impresión desde @/lib/print-direct, que antes configura el
// POS con lo de Next. En la app ya está configurado con lo suyo.
export { printReceipt, type PrintOutcome } from "@turkana/pos-ui/print-direct";
