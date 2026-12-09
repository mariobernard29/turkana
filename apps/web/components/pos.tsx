"use client";

// Puntos de entrada de la web al punto de venta, que vive en @turkana/pos-ui.
// Importar desde aquí (y no del paquete directo) garantiza que el POS ya está
// configurado con lo de Next antes de pintar nada.
import "@/lib/pos-plataforma";

export { PosSale, type PosProduct } from "@turkana/pos-ui/pos-sale";
export { PosOpen } from "@turkana/pos-ui/pos-open";
export { PosRegisterPicker, type PickerRegister } from "@turkana/pos-ui/pos-register-picker";
export { PosBootstrap } from "@turkana/pos-ui/pos-bootstrap";
export { AttendanceKiosk } from "@turkana/pos-ui/attendance-kiosk";
export { VariantSearch } from "@turkana/pos-ui/variant-search";
export { PaymentCalculator } from "@turkana/pos-ui/payment-calculator";
