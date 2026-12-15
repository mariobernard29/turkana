import { CajaApp } from "@/components/caja/caja-app";

// La caja del iPad sin servidor (F7): Vercel entrega esta página como archivo y
// no vuelve a ejecutar nada. Quién entra lo comprueba el navegador, y lo que de
// verdad protege los datos es la RLS de Supabase con la sesión de la cajera.
// /pos sigue igual mientras el personal prueba ésta.
export const dynamic = "force-static";
export const metadata = { title: "Turkana POS" };

export default function CajaPage() {
  return <CajaApp />;
}
