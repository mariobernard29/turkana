-- 0036 · Nadie puede editar su propio perfil por PostgREST
--
-- Preparación para que el punto de venta y el panel dejen de usar la llave de
-- servicio y lean con el JWT de cada persona (ver docs/separacion-pos-escritorio.md).
-- Mientras todo pasa por `service_role`, que se salta RLS, esta política no la
-- evalúa nadie. En cuanto un cliente empiece a hablarle a PostgREST con el token
-- del usuario, se vuelve la única puerta de `profiles`.
--
-- Y tal como estaba, esa puerta dejaba subir de rango:
--
--   profiles_admin_write: for all using (has_permission('usuarios.crear'))
--
-- `profiles` es donde vive `role_id`. Así que cualquiera con ese permiso podía
-- hacer `PATCH /rest/v1/profiles?id=eq.<el suyo>` con otro `role_id` y volverse
-- super_admin. Y el permiso está más repartido de lo que parece: el rol `cajero`
-- lo tiene en producción —no por el seed, que sólo le da caja.corte y
-- resguardo.crear, sino porque se activó a mano en Ajustes → Permisos—.
--
-- Por eso el arreglo va en dos capas:
--
--   1. La política deja de permitir escribir el propio renglón. Esto sobrevive a
--      que alguien vuelva a marcar la casilla en Ajustes → Permisos, que es
--      justo lo que haría inútil arreglarlo sólo en los datos.
--   2. Se le quita `usuarios.crear` al rol `cajero`. Defensa en profundidad: hoy
--      no lo usa nada —ninguna línea del código lo menciona, y las pantallas de
--      personal exigen `requireSuperAdmin()`—, así que quitarlo no cambia lo que
--      una cajera puede hacer en el sistema. Los otros permisos que se le
--      activaron a mano (`inventario.ajustar`, `credito.modificar`) NO se tocan:
--      ésos sí son decisiones de operación de la joyería.
--
-- Qué NO rompe: el alta y la edición de personal del panel pasan por
-- `auth.admin` + `service_role` (app/admin/ajustes/user-actions.ts), que ignora
-- esta política. Y la lectura no se toca: `profiles_self_or_staff` sigue
-- dejando que cada quien se vea y que el personal vea a todos, que es de donde
-- `lib/auth.ts` saca el nombre y el rol para pintar el encabezado.
--
-- El día que exista la Edge Function `staff-admin`, ella será quien edite
-- perfiles, con su propia validación de rol y sin pasar por aquí.
--
-- Pega y ejecuta en: Supabase → SQL Editor. Idempotente.

-- ── 1. La política ─────────────────────────────────────────────────────────
-- ALTER en vez de DROP + CREATE: si algo falla a media migración, la tabla no
-- se queda ni un instante sin política de escritura.
alter policy profiles_admin_write on public.profiles
  using (has_permission('usuarios.crear') and id <> auth.uid())
  with check (has_permission('usuarios.crear') and id <> auth.uid());

-- ── 2. El permiso de más ───────────────────────────────────────────────────
delete from public.role_permissions rp
using public.roles r, public.permissions p
where rp.role_id = r.id
  and rp.permission_id = p.id
  and r.key = 'cajero'
  and p.key = 'usuarios.crear';

-- Comprobación: debe devolver 0 renglones.
--
--   select r.key, p.key
--     from role_permissions rp
--     join roles r on r.id = rp.role_id
--     join permissions p on p.id = rp.permission_id
--    where r.key = 'cajero' and p.key = 'usuarios.crear';
--
-- Para revertir la capa 2 (si de verdad se quería):
--
--   insert into role_permissions (role_id, permission_id)
--   select r.id, p.id from roles r join permissions p on p.key = 'usuarios.crear'
--    where r.key = 'cajero' on conflict do nothing;
--
-- Para revertir la capa 1 (no recomendado):
--
--   alter policy profiles_admin_write on public.profiles
--     using (has_permission('usuarios.crear'))
--     with check (has_permission('usuarios.crear'));
