// attendance · el checador
//
// POR QUÉ ESTA FUNCIÓN ES OBLIGATORIA
// De las seis del plan, ésta no se puede evitar. `attendance_employees` y
// `attendance_records` tienen RLS activa SIN NINGUNA política, a propósito
// (0032): nadie las lee ni las escribe con el JWT de una cajera. Y el hash del
// PIN no debe salir de la base ni llegar a la PC del mostrador. Así que alguien
// con `service_role` tiene que verificar el PIN, y ese alguien es esto.
//
// QUÉ HACE Y QUÉ NO
// Verifica el PIN —lo único que no puede vivir en Postgres, porque el hash es
// scrypt y pgcrypto no lo trae— y le pasa el marcaje a `attendance_punch()`
// (0041), que hace el resto en una sola transacción. Antes eran seis consultas
// sueltas en una server action.
//
// La administración de asistencia (altas de personal, correcciones de
// marcajes, horarios, nómina) NO está aquí. Esas pantallas se mueven en la Fase
// 3, con el resto del admin, y hasta entonces siguen funcionando con las server
// actions de Vercel. Meterlas hoy sería escribir una copia de 230 líneas que
// nadie llamaría todavía.
//
// AUTENTICACIÓN
// `verify_jwt = true`, y además personal: el checador vive dentro del POS, así
// que quien lo abre ya entró. Eso es lo mismo que hace hoy `punch()` con su
// `requireStaff("/pos/asistencia")`. Que el token sea válido NO alcanza: cada
// clienta de Rewards también es `authenticated` (ver _shared/staff.ts).
//
// REGLA DEL NEGOCIO QUE NO SE TOCA
// Al personal nunca se le dice si llegó tarde o temprano; eso sólo sale en los
// reportes del super admin. Por eso la respuesta no trae el horario ni nada que
// permita deducirlo.
import { scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
import { adminClient } from "../_shared/db.ts";
import { quienLlama } from "../_shared/staff.ts";
import { handleOptions, json } from "../_shared/cors.ts";

const PIN_RE = /^\d{4}$/;
const CODE_RE = /^\d{1,6}$/;
const MAX_FALLOS = 5;
const BLOQUEO_MS = 5 * 60_000;

// El mismo mensaje para "ese código no existe", "está inactiva" y "el PIN está
// mal": distinguirlos regala qué códigos están en uso.
const MAL = "Código o PIN incorrecto";
const BLOQUEADA = "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.";

function scrypt(pin: string, salt: Buffer, len: number): Promise<Buffer> {
  return new Promise((ok, fail) =>
    scryptCb(pin, salt, len, (e: Error | null, b: Buffer) => (e ? fail(e) : ok(b)))
  );
}

/**
 * Mismo formato que `hashPin()` en el servidor de hoy: `scrypt$salt$hash`, en
 * hexadecimal, con los parámetros por omisión de scrypt. Los PIN que ya están
 * guardados tienen que seguir sirviendo, así que esto NO se puede "mejorar"
 * sin volver a pedirle el PIN a cada persona.
 */
async function pinCorrecto(pin: string, guardado: string): Promise<boolean> {
  const [algo, saltHex, hashHex] = (guardado ?? "").split("$");
  if (algo !== "scrypt" || !saltHex || !hashHex) return false;
  const esperado = Buffer.from(hashHex, "hex");
  const actual = await scrypt(pin, Buffer.from(saltHex, "hex"), esperado.length);
  return timingSafeEqual(actual, esperado);
}

type Empleada = {
  id: string;
  full_name: string;
  pin_hash: string;
  active: boolean;
  failed_attempts: number;
  locked_until: string | null;
};

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;

  try {
    const staff = await quienLlama(req);
    if (!staff) return json({ ok: false, error: "Sin permisos de personal" }, 403);

    const body = await req.json().catch(() => ({}));
    if (body.op && body.op !== "punch") {
      return json({ ok: false, error: `Operación desconocida: ${body.op}` }, 400);
    }

    const code = String(body.code ?? "").trim();
    const pin = String(body.pin ?? "").trim();
    if (!CODE_RE.test(code) || !PIN_RE.test(pin)) return json({ ok: false, error: MAL });

    const db = adminClient();
    const { data } = await db
      .from("attendance_employees")
      .select("id, full_name, pin_hash, active, failed_attempts, locked_until")
      .eq("code", code)
      .maybeSingle();
    const emp = data as Empleada | null;
    if (!emp || !emp.active) return json({ ok: false, error: MAL });

    const ahora = new Date();
    if (emp.locked_until && new Date(emp.locked_until) > ahora) {
      return json({ ok: false, error: BLOQUEADA });
    }

    if (!(await pinCorrecto(pin, emp.pin_hash))) {
      const fallos = (emp.failed_attempts ?? 0) + 1;
      const toca = fallos >= MAX_FALLOS;
      await db.from("attendance_employees").update({
        // Al bloquear se reinicia la cuenta: el bloqueo ya es el castigo, y si
        // no se reiniciara, el primer error después de que expire volvería a
        // bloquear.
        failed_attempts: toca ? 0 : fallos,
        locked_until: toca ? new Date(ahora.getTime() + BLOQUEO_MS).toISOString() : null,
      }).eq("id", emp.id);
      return json({ ok: false, error: toca ? BLOQUEADA : MAL });
    }

    if (emp.failed_attempts || emp.locked_until) {
      await db.from("attendance_employees")
        .update({ failed_attempts: 0, locked_until: null })
        .eq("id", emp.id);
    }

    // De aquí en adelante todo es una sola transacción, dentro de la base.
    const { data: res, error } = await db.rpc("attendance_punch", {
      p_employee: emp.id,
      p_register: body.registerId || null,
      p_device: body.deviceId || null,
    });

    if (error) {
      // 'TK003' es un mensaje escrito para quien está parado en el checador
      // ("Nadia, ya registraste tu entrada hace un momento"). Cualquier otro
      // error es nuestro, y no se le echa encima a quien sólo quería marcar.
      if (error.code === "TK003") return json({ ok: false, error: error.message });
      console.error("[attendance] attendance_punch:", error);
      return json({ ok: false, error: "No se pudo registrar. Inténtalo de nuevo." });
    }

    const r = res as { kind: "in" | "out"; name: string; at: string; worked_min?: number };
    return json({
      ok: true,
      kind: r.kind,
      name: r.name,
      at: r.at,
      ...(r.worked_min != null ? { workedMin: Number(r.worked_min) } : {}),
    });
  } catch (e) {
    console.error("[attendance]", e);
    return json({ ok: false, error: "No se pudo registrar. Inténtalo de nuevo." }, 500);
  }
});
