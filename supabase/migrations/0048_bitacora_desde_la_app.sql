-- 0048_bitacora_desde_la_app.sql
-- La app de escritorio escribe en la bitácora con la sesión de quien entró.
--
-- Hasta ahora `audit_logs` sólo tenía política de lectura, porque la escribían
-- el servidor de Vercel (con la llave de servicio) y las funciones de la base.
-- Desde la app de escritorio el insert no pasaba la RLS y se perdía en silencio:
-- la importación del Excel, los cambios de estado de pedidos y los envíos de guía
-- no dejaban rastro.
--
-- Reglas:
--   · Sólo el personal (is_staff()).
--   · Sólo a nombre propio: actor_id tiene que ser quien está conectado. Nadie
--     puede anotar algo a nombre de otra persona.
--   · Sólo agregar. Nadie desde la app edita ni borra la bitácora; eso queda
--     también fuera de los permisos de la tabla, no sólo de la RLS.

create policy "audit_logs_staff_insert" on audit_logs
  for insert to authenticated
  with check (is_staff() and actor_id = (select auth.uid()));

revoke update, delete, truncate on audit_logs from anon, authenticated;
revoke insert on audit_logs from anon;
