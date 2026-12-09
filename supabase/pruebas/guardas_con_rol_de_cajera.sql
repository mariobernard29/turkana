-- Prueba de las guardas de caja CON EL ROL QUE VA A USAR ELECTRON (0038–0040)
--
-- ─────────────────────────────────────────────────────────────────────────────
-- SE PUEDE CORRER EN PRODUCCIÓN, CON LA TIENDA ABIERTA.
--
-- Un solo bloque `do` que termina SIEMPRE en excepción, así que se deshace solo.
-- El resultado viaja DENTRO del mensaje de error: si dice "PRUEBA OK", pasó.
-- No quitarle el `raise` del final. No se come folios: no crea ninguna orden.
--
-- POR QUÉ ESTA PRUEBA, ADEMÁS DE guardas_de_caja.sql
-- Esa otra corre como `postgres`, que puede todo. Pero la 0039 y la 0040 le
-- quitaron a `authenticated` el `execute` sobre las funciones de guarda, y
-- `authenticated` es justo el rol con el que va a escribir Electron. Quedaba una
-- duda que no se contesta leyendo el ACL: ¿un trigger sigue disparando para un
-- rol que ya NO puede ejecutar su función?
--
-- Sí. Postgres revisa el `execute` al CREAR el trigger, no cada vez que se
-- dispara. Pero eso es el camino del dinero de una tienda que opera a diario, y
-- ahí no se confía en lo que uno recuerda de la documentación: se prueba con el
-- rol de verdad. Esto es lo que lo prueba.
--
-- Qué comprueba, todo con `set local role authenticated`:
--   1. La guarda del turno cerrado dispara igual.
--   2. La guarda de no sacar más efectivo del que hay dispara igual.
--   3. Una venta legítima en un turno abierto sí pasa (las guardas no estorban).
--   4. `cash_en_caja()` quedó fuera del alcance de `authenticated`.

do $$
declare
  v_staff   uuid;
  v_reg     uuid;
  v_ses     uuid;
  v_cerrado uuid;
  v_rep     text := '';
begin
  select p.id into v_staff from profiles p join roles r on r.id = p.role_id
   where r.key in ('cajero','admin','gerente') limit 1;
  if v_staff is null then
    raise exception 'PRUEBA NO CORRIÓ: no hay ningún perfil de personal';
  end if;

  select r.id into v_reg from cash_registers r
   where not exists (select 1 from cash_sessions s
                      where s.register_id = r.id and s.status = 'open') limit 1;
  if v_reg is null then
    raise exception 'PRUEBA NO CORRIÓ: todas las cajas tienen turno abierto. '
      'Correrla cuando al menos una esté cerrada.';
  end if;

  insert into cash_sessions (register_id, cashier_id, opening_float_cents, status)
  values (v_reg, v_staff, 10000, 'open') returning id into v_ses;
  insert into cash_sessions (register_id, cashier_id, opening_float_cents, status, closed_at)
  values (v_reg, v_staff, 0, 'closed', now()) returning id into v_cerrado;

  -- A partir de aquí dejamos de ser `postgres`: somos una cajera de verdad, con
  -- el claim de su JWT y con el rol `authenticated`, que es el que usará Electron
  -- y al que la 0039 y la 0040 le quitaron el execute sobre las guardas.
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_staff, 'user_role', 'cajero')::text, true);
  set local role authenticated;

  -- 1. ¿Sigue disparando el trigger del turno cerrado?
  begin
    insert into cash_movements (session_id, type, method, amount_cents, created_by)
    values (v_cerrado, 'sale', 'cash', 5000, v_staff);
    raise exception 'PRUEBA FALLÓ (1): con rol authenticated el trigger ya no dispara, '
      'la venta entró a un turno cerrado';
  exception
    when sqlstate 'TK002' then
      v_rep := v_rep || E'\n  1 · turno cerrado: el trigger disparó igual — OK';
    when insufficient_privilege then
      -- Si sale esto, el problema es otro: la RLS de cash_movements.
      raise exception 'PRUEBA FALLÓ (1): authenticated ya no puede escribir en caja (%)', sqlerrm;
  end;

  -- 2. ¿Y la de no sacar más efectivo del que hay?
  begin
    insert into cash_movements (session_id, type, method, amount_cents, notes, created_by)
    values (v_ses, 'expense', 'cash', 99999, 'Gasto de prueba', v_staff);
    raise exception 'PRUEBA FALLÓ (2): se gastó más efectivo del que hay en el cajón';
  exception when sqlstate 'TK002' then
    v_rep := v_rep || E'\n  2 · gasto mayor al efectivo: el trigger disparó igual — OK';
  end;

  -- 3. Una venta legítima sí pasa.
  insert into cash_movements (session_id, type, method, amount_cents, created_by)
  values (v_ses, 'sale', 'cash', 5000, v_staff);
  v_rep := v_rep || E'\n  3 · venta normal en turno abierto: aceptada — OK';

  -- 4. Y el efectivo del cajón quedó fuera de su alcance.
  begin
    perform cash_en_caja(v_ses);
    raise exception 'PRUEBA FALLÓ (4): authenticated todavía puede leer el efectivo del cajón';
  exception when insufficient_privilege then
    v_rep := v_rep || E'\n  4 · cash_en_caja: fuera del alcance de authenticated — OK';
  end;

  reset role;
  -- Este raise es el que deshace TODO lo de arriba. No quitarlo.
  raise exception E'PRUEBA OK · todo se deshizo, no quedó nada en la base.%', v_rep;
end $$;
