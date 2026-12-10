-- ============================================================================
-- 0045 · Ajustes y avisos con la sesión del personal
-- ============================================================================
-- Dos escrituras que el panel hacía con la llave de servicio (que se salta la
-- RLS) y que la caja de escritorio hace con la sesión de quien entró:
--
-- 1) app_settings: los parámetros del negocio (envíos, límite de caja, alertas)
--    y el contenido de la tienda (carrusel, banners). Hasta ahora sólo había
--    política de lectura. Sólo los administradores pueden escribir, igual que
--    lo comprobaba el servidor de la web. No se permite borrar.
--
-- 2) notifications: los avisos del dashboard (p. ej. "seguimiento enviado por
--    WhatsApp"). Cualquier persona del personal puede crearlos; leerlos ya
--    estaba permitido. No se permite cambiarlos ni borrarlos.
create policy "settings_admin_insert" on app_settings
  for insert with check (auth_role() in ('super_admin', 'admin'));

create policy "settings_admin_update" on app_settings
  for update using (auth_role() in ('super_admin', 'admin'))
  with check (auth_role() in ('super_admin', 'admin'));

create policy "notifications_staff_insert" on notifications
  for insert with check (is_staff());
