// La web importa el POS desde @/components/pos, que lo configura con lo de
// Next. En la app ya está configurado con lo suyo (plataforma.tsx): aquí sólo
// se reexporta lo que usan las pantallas del admin.
export { VariantSearch } from "@turkana/pos-ui/variant-search";
export { PaymentCalculator } from "@turkana/pos-ui/payment-calculator";
