-- Prueba de 0043: apartados, fiado, cambios y avisos de la cola sin conexión
--
-- ─────────────────────────────────────────────────────────────────────────────
-- SE PUEDE CORRER EN PRODUCCIÓN, CON LA TIENDA ABIERTA.
--
-- Mismo patrón que las otras pruebas: UN bloque `do` que termina SIEMPRE en
-- excepción, así que todo se deshace solo. Si el mensaje dice "PRUEBA OK",
-- pasó. No quitarle el `raise` del final ni envolverla en begin/commit.
--
-- No toca nada real: crea su propia caja, su turno, su clienta y un producto
-- de prueba con dos piezas (A $1,000 talla 7, con 3 en existencia; B $1,500,
-- con 2). Los candados de inventario caen sólo sobre esas filas.
--
-- Corre como `authenticated` con el token de una cajera.
--
-- Qué comprueba:
--   L1. Apartado de A + B con $500 de anticipo: total $2,500, cada pieza
--       reservada, el anticipo en `layaway_payments` y en caja, y la pieza se
--       llama igual que en la venta ("… · Talla 7").
--   L2. Apartado que no alcanza (2 de B, queda 1 libre): rechazado, y no queda
--       ni el apartado ni la reserva.
--   L3. Abono mayor que el saldo: se topa en el saldo ($2,000), y entra a caja.
--   L4. Otro abono ya liquidado: rechazado.
--   L5. Entrega: orden con las dos piezas pagada con 'layaway', las reservas
--       liberadas, las piezas fuera del inventario, el apartado cerrado, y
--       NINGÚN movimiento de caja (el dinero ya entró en abonos).
--   L6. Entregarlo otra vez: rechazado.
--   L7. Apartado con anticipo en un turno que no existe: rechazado por la
--       guarda de caja, y no queda ni el apartado ni la reserva (hoy quedaban).
--   F1. Abrir cuenta de fiado. F2. Abrir otra activa: rechazado.
--   F3. Abonar a una cuenta sin saldo: rechazado.
--   F4. Abono mayor que el saldo: se topa, y entra a caja como abono de crédito.
--   X1. Cambio de A por B: sale B, reingresa A, se cobra la diferencia.
--   X2. Cambio sin existencias de la pieza nueva: rechazado, y la devuelta NO
--       reingresó (hoy sí).
--   X3. Cambio de B por A: se reembolsa la diferencia.
--   S1. Aviso de venta sin conexión sin existencias: `sync_queue` en conflicto
--       y aviso al gerente. S2. Aviso inventado: rechazado.
--   Z1. Una clienta de Rewards (también `authenticated`): rechazada.

do $$
declare
  v_staff uuid;
  v_reg   uuid;
  v_ses   uuid;
  v_cli   uuid;
  v_prod  uuid;
  v_a     uuid;
  v_b     uuid;
  v_loc   uuid;
  v_lay   uuid;
  v_cta   uuid;
  v_dev   uuid := gen_random_uuid();
  v_res   jsonb;
  v_n     bigint;
  v_rep   text := '';
begin
  select p.id into v_staff from profiles p join roles r on r.id = p.role_id
   where r.key in ('cajero','admin','gerente','super_admin') and p.is_active and p.deleted_at is null
   order by (r.key = 'cajero') desc limit 1;
  if v_staff is null then
    raise exception 'PRUEBA NO CORRIÓ: no hay ningún perfil de personal';
  end if;
  select id into v_loc from inventory_locations where key = 'tienda';

  -- ── Escenario propio ────────────────────────────────────────────────────
  insert into cash_registers (name) values ('ZZZ PRUEBA Caja') returning id into v_reg;
  insert into cash_sessions (register_id, cashier_id, opening_float_cents, status)
  values (v_reg, v_staff, 100000, 'open') returning id into v_ses;
  insert into customers (full_name, phone) values ('ZZZ PRUEBA Apartados', '6680000000') returning id into v_cli;
  insert into products (name, slug) values ('ZZZ Prueba', 'zzz-prueba-' || gen_random_uuid()) returning id into v_prod;
  insert into product_variants (product_id, sku, price_cents, attributes)
  values (v_prod, 'ZZZ-A-' || left(gen_random_uuid()::text, 6), 100000, '{"talla":"7"}') returning id into v_a;
  insert into product_variants (product_id, sku, price_cents)
  values (v_prod, 'ZZZ-B-' || left(gen_random_uuid()::text, 6), 150000) returning id into v_b;
  insert into stock_levels (variant_id, location_id, quantity) values (v_a, v_loc, 3), (v_b, v_loc, 2);

  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_staff, 'role', 'authenticated', 'user_role', 'cajero')::text, true);
  execute 'set local role authenticated';

  -- ════ APARTADOS ═════════════════════════════════════════════════════════
  -- L1
  v_res := pos_layaway_create(jsonb_build_object(
    'session_id', v_ses, 'customer_id', v_cli, 'anticipo_cents', 50000, 'method', 'cash',
    'items', jsonb_build_array(jsonb_build_object('variant_id', v_a, 'qty', 1),
                               jsonb_build_object('variant_id', v_b, 'qty', 1))));
  v_lay := (v_res->>'layaway_id')::uuid;
  execute 'reset role';
  if (v_res->>'total')::bigint <> 250000 or (v_res->>'anticipo')::bigint <> 50000
     or (select paid_cents from layaways where id = v_lay) <> 50000
     or (select reserved from stock_levels where variant_id = v_a) <> 1
     or (select reserved from stock_levels where variant_id = v_b) <> 1
     or (select count(*) from layaway_payments where layaway_id = v_lay) <> 1
     or (select count(*) from cash_movements where reference_id = v_lay and type = 'in'
           and method = 'cash' and amount_cents = 50000) <> 1
     or v_res#>>'{lines,0,name}' <> 'ZZZ Prueba · Talla 7'
     or v_res#>>'{customer,phone}' <> '6680000000' then
    raise exception 'PRUEBA FALLÓ (L1): %', v_res;
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  L1 · apartado A+B con 500 de anticipo: total 2500, reservas, abono y caja, «· Talla 7» — OK';

  -- L2
  begin
    perform pos_layaway_create(jsonb_build_object(
      'session_id', v_ses, 'customer_id', v_cli,
      'items', jsonb_build_array(jsonb_build_object('variant_id', v_b, 'qty', 2))));
    raise exception 'PRUEBA FALLÓ (L2): se apartó más de lo que hay';
  exception when sqlstate 'TK001' then
    execute 'reset role';
    if (select count(*) from layaways where customer_id = v_cli) <> 1
       or (select reserved from stock_levels where variant_id = v_b) <> 1 then
      raise exception 'PRUEBA FALLÓ (L2): el rechazo dejó apartado o reserva';
    end if;
    execute 'set local role authenticated';
    v_rep := v_rep || format(E'\n  L2 · apartar 2 de B con 1 libre: «%s», sin dejar nada — OK', sqlerrm);
  end;

  -- L3
  v_res := pos_layaway_payment(jsonb_build_object('session_id', v_ses, 'layaway_id', v_lay,
                                                  'amount_cents', 300000, 'method', 'debit'));
  if (v_res->>'applied')::bigint <> 200000 or (v_res->>'remaining')::bigint <> 0 then
    raise exception 'PRUEBA FALLÓ (L3): %', v_res;
  end if;
  v_rep := v_rep || E'\n  L3 · abono de 3000 sobre saldo de 2000: se topa en 2000, queda 0 — OK';

  -- L4
  begin
    perform pos_layaway_payment(jsonb_build_object('session_id', v_ses, 'layaway_id', v_lay,
                                                   'amount_cents', 100, 'method', 'cash'));
    raise exception 'PRUEBA FALLÓ (L4): se abonó a un apartado liquidado';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  L4 · abonar a un liquidado: «%s» — OK', sqlerrm);
  end;

  -- L5
  execute 'reset role';
  select count(*) into v_n from cash_movements where session_id = v_ses;
  execute 'set local role authenticated';
  v_res := pos_layaway_convert(jsonb_build_object('session_id', v_ses, 'layaway_id', v_lay));
  execute 'reset role';
  if (v_res->>'total')::bigint <> 250000
     or (select count(*) from order_items oi join orders o on o.id = oi.order_id
          where o.order_number = v_res->>'order_number') <> 2
     or not exists (select 1 from payments pg join orders o on o.id = pg.order_id
                     where o.order_number = v_res->>'order_number' and pg.method = 'layaway'
                       and pg.amount_cents = 250000)
     or (select quantity from stock_levels where variant_id = v_a) <> 2
     or (select reserved from stock_levels where variant_id = v_a) <> 0
     or (select quantity from stock_levels where variant_id = v_b) <> 1
     or (select reserved from stock_levels where variant_id = v_b) <> 0
     or (select status from layaways where id = v_lay) <> 'completed'
     or (select count(*) from cash_movements where session_id = v_ses) <> v_n then
    raise exception 'PRUEBA FALLÓ (L5): %', v_res;
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  L5 · entrega: orden de 2 piezas pagada en abonos, reservas liberadas, piezas fuera, sin tocar la caja — OK';

  -- L6
  begin
    perform pos_layaway_convert(jsonb_build_object('session_id', v_ses, 'layaway_id', v_lay));
    raise exception 'PRUEBA FALLÓ (L6): se entregó dos veces';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  L6 · entregarlo otra vez: «%s» — OK', sqlerrm);
  end;

  -- L7
  begin
    perform pos_layaway_create(jsonb_build_object(
      'session_id', gen_random_uuid(), 'customer_id', v_cli, 'anticipo_cents', 1000, 'method', 'cash',
      'items', jsonb_build_array(jsonb_build_object('variant_id', v_a, 'qty', 1))));
    raise exception 'PRUEBA FALLÓ (L7): se cobró un anticipo en un turno que no existe';
  exception when sqlstate 'TK002' then
    execute 'reset role';
    if (select count(*) from layaways where customer_id = v_cli) <> 1
       or (select reserved from stock_levels where variant_id = v_a) <> 0 then
      raise exception 'PRUEBA FALLÓ (L7): el rechazo dejó apartado o reserva';
    end if;
    execute 'set local role authenticated';
    v_rep := v_rep || format(E'\n  L7 · anticipo en turno inexistente: «%s», sin apartado ni reserva — OK', sqlerrm);
  end;

  -- ════ FIADO ═════════════════════════════════════════════════════════════
  -- F1
  v_res := pos_credit_account_create(jsonb_build_object('customer_id', v_cli, 'limit_cents', 300000));
  v_cta := (v_res->>'account_id')::uuid;
  -- F2
  begin
    perform pos_credit_account_create(jsonb_build_object('customer_id', v_cli, 'limit_cents', 1));
    raise exception 'PRUEBA FALLÓ (F2): se abrió una segunda cuenta activa';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  F1/F2 · abrir cuenta, y otra activa: «%s» — OK', sqlerrm);
  end;
  -- F3
  begin
    perform pos_credit_payment(jsonb_build_object('session_id', v_ses, 'account_id', v_cta,
                                                  'amount_cents', 100, 'method', 'cash'));
    raise exception 'PRUEBA FALLÓ (F3): se abonó a una cuenta sin saldo';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  F3 · abonar sin saldo: «%s» — OK', sqlerrm);
  end;
  -- F4
  execute 'reset role';
  update credit_accounts set balance_cents = 10000 where id = v_cta;
  execute 'set local role authenticated';
  v_res := pos_credit_payment(jsonb_build_object('session_id', v_ses, 'account_id', v_cta,
                                                 'amount_cents', 15000, 'method', 'transfer'));
  execute 'reset role';
  if (v_res->>'applied')::bigint <> 10000 or (v_res->>'remaining')::bigint <> 0
     or (select count(*) from cash_movements where reference_id = v_cta and reference_type = 'credit'
           and method = 'transfer' and amount_cents = 10000) <> 1 then
    raise exception 'PRUEBA FALLÓ (F4): %', v_res;
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  F4 · abono de 150 sobre saldo de 100: se topa, entra a caja como abono de crédito — OK';

  -- ════ CAMBIOS ═══════════════════════════════════════════════════════════
  -- X1: devuelve A, se lleva B (B tiene 1, A tiene 2)
  v_res := pos_register_exchange(jsonb_build_object('session_id', v_ses, 'return_variant_id', v_a,
                                                    'new_variant_id', v_b, 'qty', 1, 'method', 'cash'));
  execute 'reset role';
  if (v_res->>'difference')::bigint <> 50000
     or (select quantity from stock_levels where variant_id = v_a) <> 3
     or (select quantity from stock_levels where variant_id = v_b) <> 0
     or not exists (select 1 from returns where variant_id = v_a and exchange_variant_id = v_b)
     or not exists (select 1 from cash_movements where session_id = v_ses and type = 'sale'
                     and amount_cents = 50000 and reference_id is null) then
    raise exception 'PRUEBA FALLÓ (X1): %', v_res;
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  X1 · cambio A→B: sale B, reingresa A, se cobran 500 — OK';

  -- X2: B ya no tiene
  begin
    perform pos_register_exchange(jsonb_build_object('session_id', v_ses, 'return_variant_id', v_a,
                                                     'new_variant_id', v_b, 'qty', 1, 'method', 'cash'));
    raise exception 'PRUEBA FALLÓ (X2): se cambió por una pieza sin existencias';
  exception when sqlstate 'TK001' then
    execute 'reset role';
    if (select quantity from stock_levels where variant_id = v_a) <> 3 then
      raise exception 'PRUEBA FALLÓ (X2): la pieza devuelta reingresó aunque el cambio no se hizo';
    end if;
    execute 'set local role authenticated';
    v_rep := v_rep || format(E'\n  X2 · cambio sin existencias: «%s», la devuelta no reingresó — OK', sqlerrm);
  end;

  -- X3: devuelve B (que no tiene existencia, pero reingresa), se lleva A
  v_res := pos_register_exchange(jsonb_build_object('session_id', v_ses, 'return_variant_id', v_b,
                                                    'new_variant_id', v_a, 'qty', 1, 'method', 'debit'));
  execute 'reset role';
  if (v_res->>'difference')::bigint <> -50000
     or (select quantity from stock_levels where variant_id = v_b) <> 1
     or not exists (select 1 from cash_movements where session_id = v_ses and type = 'refund'
                     and method = 'debit' and amount_cents = 50000) then
    raise exception 'PRUEBA FALLÓ (X3): %', v_res;
  end if;
  execute 'set local role authenticated';
  v_rep := v_rep || E'\n  X3 · cambio B→A: se reembolsan 500 — OK';

  -- ════ COLA SIN CONEXIÓN ═════════════════════════════════════════════════
  -- S1
  perform pos_sync_aviso(jsonb_build_object('device_id', v_dev, 'client_op_id', 'op-prueba',
                                            'kind', 'stock', 'error', 'Sin stock suficiente para X',
                                            'payload', jsonb_build_object('x', 1)));
  execute 'reset role';
  if (select status from sync_queue where device_id = v_dev and client_op_id = 'op-prueba') <> 'conflict'
     or not exists (select 1 from notifications where type = 'sync_conflict'
                     and data->>'client_op_id' = 'op-prueba') then
    raise exception 'PRUEBA FALLÓ (S1): no quedó el conflicto o el aviso';
  end if;
  execute 'set local role authenticated';
  -- S2
  begin
    perform pos_sync_aviso(jsonb_build_object('device_id', v_dev, 'client_op_id', 'op-prueba', 'kind', 'lo-que-sea'));
    raise exception 'PRUEBA FALLÓ (S2): se aceptó un aviso inventado';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  S1/S2 · aviso de conflicto anotado; uno inventado: «%s» — OK', sqlerrm);
  end;

  -- Z1
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', gen_random_uuid(), 'role', 'authenticated', 'user_role', 'customer')::text, true);
  begin
    perform pos_credit_account_create(jsonb_build_object('customer_id', v_cli, 'limit_cents', 1));
    raise exception 'PRUEBA FALLÓ (Z1): una clienta abrió una cuenta de fiado';
  exception when sqlstate '42501' then
    v_rep := v_rep || format(E'\n  Z1 · clienta de Rewards: «%s» — OK', sqlerrm);
  end;

  -- Este raise es el que deshace TODO lo de arriba. No quitarlo.
  raise exception E'PRUEBA OK · todo se deshizo, no quedó nada en la base.%', v_rep;
end $$;
