// staff-admin · administrar al personal desde la caja de escritorio
//
// Altas, bajas, roles, número de empleado y permisos por rol. Todo eso exige la
// llave de servicio (auth.admin, y tablas que el personal sólo puede leer), que
// no puede bajar a la PC del mostrador. La web hace lo mismo con sus server
// actions; las dos usan la misma lógica: _shared/admin-usuarios.ts, copia de
// packages/core/src/admin-usuarios.ts.
//
// LA PUERTA
// `verify_jwt = true`: la plataforma valida la firma del token. De él sólo se
// cree el `sub`; el rol se vuelve a leer de la base (`quienLlama`), así que una
// cuenta desactivada o degradada en la mañana ya no entra en la tarde. Cada
// operación vuelve a exigir admin o super admin (`guardia` en el módulo), y las
// reglas finas —sólo un super admin toca a otro super admin o cambia contraseñas
// ajenas, nadie se desactiva a sí mismo— viven ahí también.
//
// Sólo existen las operaciones de la lista; los argumentos se pasan por nombre.
import { adminClient } from "../_shared/db.ts";
import { handleOptions, json } from "../_shared/cors.ts";
import { quienLlama } from "../_shared/staff.ts";
import * as us from "../_shared/admin-usuarios.ts";

const ADMIN = ["super_admin", "admin"];

type A = Record<string, unknown>;
const s = (v: unknown) => (typeof v === "string" ? v : "");

const OPS: Record<string, (db: us.AdminDb, actor: us.Actor, a: A) => Promise<unknown>> = {
  directory: (db, actor) => us.getStaffDirectory(db, actor),
  roles: (db, actor) => us.getRolesData(db, actor),
  create: (db, actor, a) => us.createStaffUser(db, actor, {
    email: s(a.email), password: s(a.password), fullName: s(a.fullName),
    roleId: s(a.roleId), employeeCode: s(a.employeeCode) || undefined,
  }),
  set_code: (db, actor, a) => us.setEmployeeCode(db, actor, s(a.userId), s(a.code)),
  set_role: (db, actor, a) => us.setUserRole(db, actor, s(a.userId), s(a.roleId)),
  update: (db, actor, a) => us.updateStaffUser(db, actor, s(a.userId), {
    fullName: typeof a.fullName === "string" ? a.fullName : undefined,
    email: typeof a.email === "string" ? a.email : undefined,
    password: typeof a.password === "string" ? a.password : undefined,
  }),
  set_active: (db, actor, a) => us.toggleUserActive(db, actor, s(a.userId), a.active === true),
  delete: (db, actor, a) => us.deleteStaffUser(db, actor, s(a.userId)),
  reactivate: (db, actor, a) => us.reactivateStaffUser(db, actor, s(a.userId)),
  toggle_permission: (db, actor, a) => us.toggleRolePermission(db, actor, s(a.roleId), s(a.permissionId), a.enabled === true),
};

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;
  try {
    const staff = await quienLlama(req);
    if (!staff) return json({ ok: false, error: "Sin sesión del personal" }, 401);
    if (!ADMIN.includes(staff.role)) {
      return json({ ok: false, error: "Solo administradores pueden gestionar usuarios" }, 403);
    }

    const body = await req.json().catch(() => ({})) as A;
    const op = s(body.op);
    const fn = OPS[op];
    if (!fn) return json({ ok: false, error: `Operación desconocida: ${op}` }, 400);

    const r = await fn(adminClient(), { id: staff.id, role: staff.role }, (body.args ?? {}) as A);
    // Sin contraseñas ni correos en el registro: sólo quién y qué.
    console.log(`[staff-admin] ${staff.role} ${staff.id.slice(0, 8)} · ${op}`);
    return json({ ok: true, data: r });
  } catch (e) {
    console.error("[staff-admin] excepción:", e);
    return json({ ok: false, error: "No se pudo completar la operación" }, 500);
  }
});
