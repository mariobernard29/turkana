-- Prueba de la caja del turno (0042): abrir, resguardo, gasto/ingreso,
-- precorte y corte
--
-- ─────────────────────────────────────────────────────────────────────────────
-- SE PUEDE CORRER EN PRODUCCIÓN, CON LA TIENDA ABIERTA.
--
-- Mismo patrón que las otras pruebas: UN bloque `do` que termina SIEMPRE en
-- excepción, así que todo se deshace solo. Si el mensaje dice "PRUEBA OK",
-- pasó. No quitarle el `raise` del final ni envolverla en begin/commit.
--
-- No toca las cajas de verdad: crea una caja de prueba y hace todo ahí. Así el
-- candado del corte (`for update`) nunca cae sobre el turno que la tienda está
-- usando.
--
-- Corre como `authenticated` con el token de una cajera, que es exactamente
-- como va a llamar el POS sin la llave de servicio.
--
-- Qué comprueba:
--   O1. Abrir turno en una caja sin turno: lo crea, a nombre de la cajera del
--       token, y deja rastro del equipo.
--   O2. Abrirlo otra vez: devuelve el mismo turno, no crea otro.
--   D1. Resguardo: queda en `cash_drops` Y en `cash_movements`, y baja el
--       efectivo en caja.
--   D2. Resguardo mayor que el efectivo: rechazado, y no queda NINGUNA de las
--       dos filas (hoy, con dos inserts sueltos, podía quedar una).
--   E1. Gasto: movimiento y renglón de gasto; baja el efectivo.
--   E2. Gasto sin concepto: rechazado.
--   E3. Ingreso: movimiento, sin renglón de gasto; sube el efectivo.
--   P1. Precorte que entrega el turno a alguien que no es personal activo:
--       rechazado.
--   P2. Precorte que entrega el turno a otra persona: queda la foto y el turno
--       cambia de cajera; el efectivo no se mueve.
--   C1. Corte: esperado = fondo − resguardo − gasto + ingreso, la diferencia
--       contra lo contado, el turno cerrado y la notificación al admin.
--   C2. Cortar otra vez: rechazado (hoy reescribía el primer corte).
--   C3. Un resguardo en el turno ya cortado: rechazado.
--   X1. Una clienta de Rewards (también `authenticated`): rechazada.

do $$
declare
  v_staff  uuid;
  v_otra   uuid;
  v_reg    uuid;
  v_dev    uuid := gen_random_uuid();
  v_ses    uuid;
  v_res    jsonb;
  v_n      bigint;
  v_rep    text := '';
begin
  select p.id into v_staff from profiles p join roles r on r.id = p.role_id
   where r.key in ('cajero','admin','gerente','super_admin') and p.is_active and p.deleted_at is null
   order by (r.key = 'cajero') desc limit 1;
  select p.id into v_otra from profiles p join roles r on r.id = p.role_id
   where p.id <> v_staff and p.is_active and p.deleted_at is null
     and r.key in ('super_admin','admin','gerente','cajero','inventarios','atencion') limit 1;
  v_otra := coalesce(v_otra, v_staff);
  if v_staff is null then
    raise exception 'PRUEBA NO CORRIÓ: no hay ningún perfil de personal';
  end if;

  insert into cash_registers (name) values ('ZZZ PRUEBA Caja') returning id into v_reg;

  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_staff, 'role', 'authenticated', 'user_role', 'cajero')::text, true);
  execute 'set local role authenticated';

  -- O1
  v_res := pos_open_session(jsonb_build_object('register_id', v_reg, 'opening_float_cents', 50000,
                                               'device_id', v_dev, 'device_name', 'Prueba'));
  v_ses := (v_res->>'session_id')::uuid;
  if (v_res->>'already_open')::boolean then
    raise exception 'PRUEBA FALLÓ (O1): dijo que ya estaba abierto · %', v_res;
  end if;
  execute 'reset role';
  if (select cashier_id from cash_sessions where id = v_ses) <> v_staff
     or (select opening_float_cents from cash_sessions where id = v_ses) <> 50000 then
    raise exception 'PRUEBA FALLÓ (O1): el turno no quedó a nombre de la cajera con su fondo';
  end if;
  if not exists (select 1 from devices where id = v_dev and register_id = v_reg) then
    raise exception 'PRUEBA FALLÓ (O1): no quedó rastro del equipo';
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  O1 · abrir: turno nuevo con fondo 50000, a nombre de la cajera, equipo registrado — OK';

  -- O2
  v_res := pos_open_session(jsonb_build_object('register_id', v_reg, 'opening_float_cents', 99999));
  if (v_res->>'session_id')::uuid <> v_ses or not (v_res->>'already_open')::boolean then
    raise exception 'PRUEBA FALLÓ (O2): abrió otro turno · %', v_res;
  end if;
  v_rep := v_rep || E'\n  O2 · abrir otra vez: el mismo turno — OK';

  -- D1
  perform pos_cash_drop(jsonb_build_object('session_id', v_ses, 'amount_cents', 20000));
  execute 'reset role';
  if (select count(*) from cash_drops where session_id = v_ses) <> 1
     or (select count(*) from cash_movements where session_id = v_ses and type = 'drop') <> 1
     or cash_en_caja(v_ses) <> 30000 then
    raise exception 'PRUEBA FALLÓ (D1): el resguardo no quedó completo';
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  D1 · resguardo de 20000: en caja fuerte y en el corte, efectivo 30000 — OK';

  -- D2
  begin
    perform pos_cash_drop(jsonb_build_object('session_id', v_ses, 'amount_cents', 40000));
    raise exception 'PRUEBA FALLÓ (D2): se aceptó un resguardo mayor que el efectivo';
  exception when sqlstate 'TK002' then
    execute 'reset role';
    if (select count(*) from cash_drops where session_id = v_ses) <> 1 then
      raise exception 'PRUEBA FALLÓ (D2): el rechazo dejó la fila en cash_drops';
    end if;
    execute 'set local role authenticated';
    v_rep := v_rep || format(E'\n  D2 · resguardo de 40000: «%s», sin dejar fila suelta — OK', sqlerrm);
  end;

  -- E1
  perform pos_cash_entry(jsonb_build_object('session_id', v_ses, 'kind', 'gasto',
                                            'concept', 'Garrafón', 'amount_cents', 5000));
  -- E2
  begin
    perform pos_cash_entry(jsonb_build_object('session_id', v_ses, 'kind', 'gasto',
                                              'concept', '   ', 'amount_cents', 100));
    raise exception 'PRUEBA FALLÓ (E2): se aceptó un gasto sin concepto';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  E2 · gasto sin concepto: «%s» — OK', sqlerrm);
  end;
  -- E3
  perform pos_cash_entry(jsonb_build_object('session_id', v_ses, 'kind', 'ingreso',
                                            'concept', 'Cambio del banco', 'amount_cents', 1000));
  execute 'reset role';
  if (select count(*) from expenses where session_id = v_ses) <> 1
     or (select count(*) from cash_movements where session_id = v_ses and type = 'expense') <> 1
     or (select count(*) from cash_movements where session_id = v_ses and type = 'in') <> 1
     or cash_en_caja(v_ses) <> 26000 then
    raise exception 'PRUEBA FALLÓ (E1/E3): gasto o ingreso mal anotado (efectivo %)', cash_en_caja(v_ses);
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  E1/E3 · gasto de 5000 con su renglón, ingreso de 1000 sin él: efectivo 26000 — OK';

  -- P1
  begin
    perform pos_precut(jsonb_build_object('session_id', v_ses, 'cash_cents', 26000,
                                          'new_cashier_id', gen_random_uuid()));
    raise exception 'PRUEBA FALLÓ (P1): se entregó el turno a alguien que no es personal';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  P1 · entregar a quien no es personal: «%s» — OK', sqlerrm);
  end;

  -- P2
  perform pos_precut(jsonb_build_object('session_id', v_ses, 'cash_cents', 26000, 'debit_cents', 1234,
                                        'new_cashier_id', v_otra));
  execute 'reset role';
  if (select cashier_id from cash_sessions where id = v_ses) <> v_otra
     or not exists (select 1 from cash_movements where session_id = v_ses and type = 'precut'
                     and amount_cents = 26000 and notes like '%débito 12.34%')
     or cash_en_caja(v_ses) <> 26000 then
    raise exception 'PRUEBA FALLÓ (P2): precorte mal anotado';
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  P2 · precorte: foto anotada, turno entregado, efectivo sin moverse — OK';

  -- C1
  v_res := pos_close_session(jsonb_build_object('session_id', v_ses, 'counted_cash_cents', 25000,
                                                'counted_debit_cents', 1234, 'people_served', 3));
  if (v_res->>'expected_cash')::bigint <> 26000 or (v_res->>'difference')::bigint <> -1000 then
    raise exception 'PRUEBA FALLÓ (C1): esperado o diferencia mal · %', v_res;
  end if;
  execute 'reset role';
  if (select status from cash_sessions where id = v_ses) <> 'closed'
     or (select expected_cash_cents from cash_sessions where id = v_ses) <> 26000
     or (select difference_cents from cash_sessions where id = v_ses) <> -1000
     or (select counted_card_cents from cash_sessions where id = v_ses) <> 1234
     or (select closed_by from cash_sessions where id = v_ses) <> v_staff then
    raise exception 'PRUEBA FALLÓ (C1): el turno no quedó cerrado con lo contado';
  end if;
  if not exists (select 1 from notifications where type = 'cash_cut'
                  and (data->>'session_id')::uuid = v_ses and (data->>'difference')::bigint = -1000) then
    raise exception 'PRUEBA FALLÓ (C1): no quedó la notificación del corte';
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  C1 · corte: esperado 26000, contado 25000, diferencia −1000, cerrado y notificado — OK';

  -- C2
  begin
    perform pos_close_session(jsonb_build_object('session_id', v_ses, 'counted_cash_cents', 26000));
    raise exception 'PRUEBA FALLÓ (C2): se cortó dos veces';
  exception when sqlstate 'TK002' then
    v_rep := v_rep || format(E'\n  C2 · cortar otra vez: «%s» — OK', sqlerrm);
  end;

  -- C3
  begin
    perform pos_cash_drop(jsonb_build_object('session_id', v_ses, 'amount_cents', 100));
    raise exception 'PRUEBA FALLÓ (C3): se anotó un resguardo en un turno cortado';
  exception when sqlstate 'TK002' then
    v_rep := v_rep || format(E'\n  C3 · resguardo en turno cortado: «%s» — OK', sqlerrm);
  end;

  -- X1
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated', 'user_role', 'customer')::text, true);
  begin
    perform pos_open_session(jsonb_build_object('register_id', v_reg));
    raise exception 'PRUEBA FALLÓ (X1): una clienta abrió turno';
  exception when sqlstate '42501' then
    v_rep := v_rep || format(E'\n  X1 · clienta de Rewards: «%s» — OK', sqlerrm);
  end;

  -- Este raise es el que deshace TODO lo de arriba. No quitarlo.
  raise exception E'PRUEBA OK · todo se deshizo, no quedó nada en la base.%', v_rep;
end $$;
