import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

// Convención Next 16 (reemplaza a middleware.ts): refresca la sesión de Supabase.
export function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    // Sólo donde hace falta. `updateSession` hace un `auth.getUser()` —una ida y
    // vuelta a Supabase— y antes esto corría en CADA navegación de la tienda
    // pública, que es tráfico anónimo sin sesión que refrescar.
    //
    // Las tres primeras son las que el middleware protege de verdad; /checkout va
    // para que a una clienta de Rewards le llegue la sesión fresca al pagar.
    "/pos/:path*",
    "/admin/:path*",
    "/rewards/cuenta/:path*",
    "/checkout/:path*",
    "/auth/:path*",
  ],
};
