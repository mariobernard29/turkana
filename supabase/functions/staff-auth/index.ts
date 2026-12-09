// staff-auth · entrar con número de empleado
//
// POR QUÉ ES OBLIGATORIA
// El mostrador entra con un número de cuatro dígitos, no con un correo. Traducir
// ese número al correo de la cuenta exige leer `profiles` y `auth.users`, o sea
// `service_role`, y eso no puede bajar a la PC del mostrador.
//
// UN CAMBIO DE FORMA RESPECTO DEL PLAN, A PROPÓSITO
// El plan pedía que esta función expusiera `lookupEmployee`: número → correo
// enmascarado, para que la pantalla de login diga "na••••••@hotmail.com" y cada
// quien reconozca su cuenta. Eso en Vercel es una server action de una pantalla
// pública, y ya se podía sondear; convertirlo en una Edge Function sin sesión
// sería dejar un endpoint dedicado a recorrer los 10 000 números de cuatro
// dígitos y sacar la lista del personal con nombre de pila y correo parcial.
//
// Así que aquí NO hay traducción de número a correo por separado. Hay una sola
// operación, `sign_in`, que recibe el número Y la contraseña y devuelve la
// sesión. El correo se resuelve adentro y nunca sale. Un número que no existe y
// una contraseña equivocada dan EXACTAMENTE la misma respuesta, así que probar
// números ya no regala nada: hay que acertarle también a la contraseña, y de eso
// se encarga el límite de intentos de Auth.
//
// La pista enmascarada se queda en la pantalla web de Vercel, donde ya estaba.
// Electron no la necesita: ahí la cajera entra en su propia máquina.
//
// La administración de personal (altas, bajas, roles, permisos) tampoco está
// aquí: se mueve en la Fase 3 con el resto del admin, y hasta entonces sigue en
// las server actions.
//
// EL REGISTRO
// Las cuatro causas de un login fallido —el número no existe, la cuenta no tiene
// correo, la contraseña está mal, la cuenta no es del personal— dan la MISMA
// respuesta a propósito. El costo es que desde afuera no se puede diagnosticar
// nada: la primera vez que se probó hubo que adivinar cuál de las cuatro era.
// Por eso cada fallo deja en el log en qué paso fue. La contraseña y el correo
// nunca se registran.
//
// AUTENTICACIÓN
// `verify_jwt = false`, obligadamente: en el login todavía no hay sesión. La
// contraseña es la autenticación. Hay que desplegarla con `--no-verify-jwt`.
import { adminClient, anonClient } from "../_shared/db.ts";
import { handleOptions, json } from "../_shared/cors.ts";

const CODE_RE = /^\d{4}$/;

// Los mismos seis de `is_staff()` en la base (0011).
const ROLES_DE_PERSONAL = [
  "super_admin", "admin", "gerente", "cajero", "inventarios", "atencion",
];

// Un solo mensaje para todo lo que puede salir mal al entrar. Decir "ese número
// no existe" es regalar cuáles de los 10 000 números están en uso; decir "no
// eres del personal" es confirmar que la cuenta existe.
const MAL = "Número de empleado o contraseña incorrectos";

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;

  try {
    const body = await req.json().catch(() => ({}));
    const op = body.op ?? "sign_in";
    if (op !== "sign_in") return json({ ok: false, error: `Operación desconocida: ${op}` }, 400);

    const identificador = String(body.identifier ?? "").trim();
    const password = String(body.password ?? "");
    if (!identificador || !password) {
      console.error("[staff-auth] paso 0: vino sin identificador o sin contraseña");
      return json({ ok: false, error: MAL }, 401);
    }

    // El campo acepta el número de empleado o, para quien lo prefiera, el correo
    // de siempre: se distinguen por la arroba.
    const porCorreo = identificador.includes("@");
    if (!porCorreo && !CODE_RE.test(identificador)) {
      console.error("[staff-auth] paso 0: el identificador no es ni cuatro dígitos ni correo");
      return json({ ok: false, error: MAL }, 401);
    }

    const db = adminClient();
    let email: string | null = identificador;

    if (!porCorreo) {
      const { data, error: ePerfil } = await db
        .from("profiles")
        .select("id")
        .eq("employee_code", identificador)
        .is("deleted_at", null)
        .maybeSingle();
      if (ePerfil) console.error("[staff-auth] paso 1, buscar el número:", ePerfil.message);
      const id = (data as { id: string } | null)?.id;
      if (!id) {
        console.error("[staff-auth] paso 1: ningún perfil con ese número");
        return json({ ok: false, error: MAL }, 401);
      }
      const { data: user, error: eUser } = await db.auth.admin.getUserById(id);
      if (eUser) console.error("[staff-auth] paso 2, leer auth.users:", eUser.message);
      email = user?.user?.email ?? null;
    }
    if (!email) {
      console.error("[staff-auth] paso 2: la cuenta no tiene correo");
      return json({ ok: false, error: MAL }, 401);
    }

    // La contraseña la revisa Auth, con su propio límite de intentos. Se usa el
    // cliente anónimo a propósito: así la sesión que vuelve es una sesión normal
    // de usuario, no algo firmado con la llave de servicio.
    const { data: sesion, error } = await anonClient().auth.signInWithPassword({ email, password });
    if (error || !sesion?.session || !sesion.user) {
      console.error("[staff-auth] paso 3, Auth rechazó la contraseña:",
        error?.status ?? "", error?.code ?? "", error?.message ?? "sin sesión");
      return json({ ok: false, error: MAL }, 401);
    }

    // Entró, pero ¿es del personal? Una clienta de Rewards tiene cuenta y
    // contraseña igual, y con su sesión en la mano el POS la trataría como
    // cajera hasta que la RLS la frenara. Mejor no darle la sesión por aquí.
    const { data: perfil } = await db
      .from("profiles")
      .select("id, full_name, employee_code, is_active, deleted_at, roles(key, role_permissions(permissions(key)))")
      .eq("id", sesion.user.id)
      .maybeSingle();

    const p = perfil as {
      id: string; full_name: string; employee_code: string | null;
      is_active: boolean; deleted_at: string | null;
      roles: { key: string; role_permissions: { permissions: { key: string } | null }[] } | null;
    } | null;

    const rol = p?.roles?.key;
    if (!p || !p.is_active || p.deleted_at || !rol || !ROLES_DE_PERSONAL.includes(rol)) {
      // La sesión ya existe del lado de Auth; se cierra para no dejarla viva.
      await db.auth.admin.signOut(sesion.session.access_token).catch(() => {});
      console.warn("[staff-auth] paso 4: entró una cuenta que no es del personal · rol:",
        rol ?? "ninguno");
      return json({ ok: false, error: MAL }, 401);
    }

    const permisos = (p.roles?.role_permissions ?? [])
      .map((rp) => rp.permissions?.key)
      .filter((k): k is string => !!k);

    // El perfil viaja junto con la sesión para que Electron pueda dibujar su
    // menú sin una segunda vuelta. El claim `user_role` del token sirve para la
    // RLS; esto es para la interfaz.
    console.log(`[staff-auth] entró ${p.employee_code} (${rol})`);

    return json({
      ok: true,
      session: {
        access_token: sesion.session.access_token,
        refresh_token: sesion.session.refresh_token,
        expires_at: sesion.session.expires_at,
      },
      staff: {
        id: p.id,
        fullName: p.full_name,
        firstName: p.full_name.trim().split(/\s+/)[0] ?? p.full_name,
        employeeCode: p.employee_code,
        role: rol,
        permissions: permisos,
      },
    });
  } catch (e) {
    console.error("[staff-auth] excepción:", e);
    return json({ ok: false, error: MAL }, 401);
  }
});
