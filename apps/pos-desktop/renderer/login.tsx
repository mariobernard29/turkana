// Entrar con número de empleado (o correo) y contraseña.
//
// Va por la Edge Function `staff-auth`, que traduce el número a la cuenta
// adentro y sólo devuelve sesión si es del personal. El mismo mensaje para todo
// lo que puede salir mal, a propósito (ver supabase/functions/staff-auth).
import { useState } from "react";
import { LogIn } from "lucide-react";
import { db, SUPABASE_URL } from "./supabase";

export function Login() {
  const [identificador, setIdentificador] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function entrar(e: React.FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/staff-auth`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string },
        body: JSON.stringify({ op: "sign_in", identifier: identificador.trim(), password }),
      });
      const r = await res.json().catch(() => ({ ok: false, error: "Respuesta inválida del servidor" }));
      if (!r.ok) { setError(r.error ?? "No se pudo entrar"); return; }
      const { error: e2 } = await db.auth.setSession({
        access_token: r.session.access_token,
        refresh_token: r.session.refresh_token,
      });
      if (e2) setError(e2.message);
    } catch {
      setError("Sin conexión. Revisa el internet e inténtalo de nuevo.");
    } finally {
      setOcupado(false);
      setPassword("");
    }
  }

  return (
    <div className="flex h-screen items-center justify-center bg-[#e6e2da]">
      <form onSubmit={entrar} className="w-full max-w-sm space-y-5 rounded-sm bg-white p-8 shadow-sm">
        <div className="text-center">
          <p className="font-serif text-3xl tracking-wide text-ink">TURKANA</p>
          <p className="mt-1 text-[10px] uppercase tracking-[0.3em] text-gold">Punto de venta</p>
        </div>
        <label className="block">
          <span className="text-xs uppercase tracking-wider text-muted">Número de empleado</span>
          <input
            autoFocus inputMode="numeric" autoComplete="username"
            value={identificador} onChange={(e) => setIdentificador(e.target.value)}
            className="mt-1 w-full border border-sand bg-cream px-3 py-2.5 text-lg tracking-widest outline-none focus:border-gold"
          />
        </label>
        <label className="block">
          <span className="text-xs uppercase tracking-wider text-muted">Contraseña</span>
          <input
            type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full border border-sand bg-cream px-3 py-2.5 outline-none focus:border-gold"
          />
        </label>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button
          type="submit" disabled={ocupado || !identificador || !password}
          className="flex w-full items-center justify-center gap-2 bg-ink py-3 text-sm uppercase tracking-wider text-cream disabled:opacity-50"
        >
          <LogIn className="h-4 w-4" strokeWidth={1.5} /> {ocupado ? "Entrando…" : "Entrar"}
        </button>
      </form>
    </div>
  );
}
