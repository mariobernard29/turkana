-- Prueba de 0045. Crea las políticas DENTRO de la transacción y termina con
-- 'PRUEBA OK', que deshace todo: no deja nada. Correr antes de aplicar 0045
-- (después, las políticas ya existen y el create falla).
do $prueba$
declare v_user uuid := (select id from profiles where employee_code = '9901'); n int; ok boolean;
begin
  execute $m$
create policy "settings_admin_insert" on app_settings
  for insert with check (auth_role() in ('super_admin', 'admin'));
create policy "settings_admin_update" on app_settings
  for update using (auth_role() in ('super_admin', 'admin'))
  with check (auth_role() in ('super_admin', 'admin'));
create policy "notifications_staff_insert" on notifications
  for insert with check (is_staff());
  $m$;

  -- A1: un admin guarda (insert y update vía upsert).
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated', 'user_role', 'admin')::text, true);
  set local role authenticated;
  insert into app_settings (key, value, description) values ('zz_prueba', '1', 'prueba')
    on conflict (key) do update set value = excluded.value;
  insert into app_settings (key, value, description) values ('zz_prueba', '2', 'prueba')
    on conflict (key) do update set value = excluded.value;
  reset role;
  if (select value from app_settings where key = 'zz_prueba') <> '2' then raise exception 'A1 no actualizó'; end if;

  -- A2: una gerente no puede.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated', 'user_role', 'gerente')::text, true);
  set local role authenticated;
  ok := false;
  begin
    insert into app_settings (key, value) values ('zz_prueba2', 'x');
  exception when insufficient_privilege then ok := true;
  end;
  if not ok then raise exception 'A2 dejó escribir a gerente'; end if;
  update app_settings set value = '3' where key = 'zz_prueba';
  get diagnostics n = row_count; if n <> 0 then raise exception 'A2 gerente actualizó'; end if;

  -- A3: la gerente sí crea un aviso; no puede borrarlo.
  insert into notifications (type, title, body, target_role) values ('prueba', 'x', 'x', 'admin');
  delete from notifications where type = 'prueba';
  get diagnostics n = row_count; if n <> 0 then raise exception 'A3 borró avisos'; end if;
  reset role;

  -- A4: anónimo no crea avisos.
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  ok := false;
  begin
    insert into notifications (type, title, body, target_role) values ('prueba', 'x', 'x', 'admin');
  exception when insufficient_privilege then ok := true;
  end;
  reset role;
  if not ok then raise exception 'A4 dejó a anon'; end if;

  raise exception 'PRUEBA OK';
end
$prueba$;
