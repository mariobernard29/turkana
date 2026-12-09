-- Prueba de pos_apply_sale (migración 0037)
--
-- ─────────────────────────────────────────────────────────────────────────────
-- SE PUEDE CORRER EN PRODUCCIÓN, CON LA TIENDA ABIERTA.
--
-- No porque sea inofensiva por casualidad, sino porque está construida para no
-- poder dejar nada: es UN bloque `do`, y termina SIEMPRE lanzando una excepción.
-- Una excepción no atrapada deshace la sentencia completa, así que las ventas de
-- prueba, el turno de prueba y los movimientos de inventario de prueba se
-- borran solos. El resultado viaja DENTRO del mensaje de error: si dice
-- "PRUEBA OK", pasó. Es un uso raro de `raise`, y es a propósito: es la única
-- forma de probar escrituras reales sin tener que confiar en que el `rollback`
-- del final se ejecute.
--
-- Por eso NO hay que envolverla en `begin`/`commit`, ni quitarle el `raise` del
-- final "para ver bien el resultado". Si se le quita, deja basura en la base.
--
-- Cómo correrla: Supabase → SQL Editor, pegar todo, Run. Va a salir en rojo.
-- Leer el texto rojo.
--
-- Qué comprueba:
--   1. Una venta normal deja orden, partidas, pagos, movimiento de caja y
--      movimiento de inventario, y descuenta el stock.
--   2. El desglose del IVA cuadra: subtotal + IVA = total.
--   3. Una venta que falla a media captura (segunda pieza sin stock) NO deja
--      nada: ni orden huérfana, ni stock descontado de la primera pieza. Esto es
--      exactamente lo que hoy sí se rompe.
--   4. El mismo client_op_id dos veces registra UNA sola venta y la segunda
--      vez devuelve el ticket de la primera.
--   5. Una venta cuyo turno ya cerró entra al turno abierto de la MISMA caja.
--
--   4b. Una venta que el POS web dejó marcada como fallida se puede
--       reintentar. Importa durante la transición: el POS web deja renglones
--       en sync_queue con 'pending', 'error' o 'conflict' y ésos se quedan.
--
-- LO ÚNICO que no se deshace: el folio. Sale de nextval('order_folio_seq') y
-- las secuencias no entran en el rollback, así que cada corrida se come cuatro
-- o cinco folios y el siguiente ticket real salta esos números. Es un hueco en
-- la numeración interna de órdenes, no en folios fiscales, pero conviene
-- saberlo antes de correrla veinte veces.
--
-- Rewards, fiado y descuentos autorizados están en pos_apply_sale_cuentas.sql.
-- Lo que sigue sin prueba automática, y hay que mirar con la interfaz: que el
-- corte del día cuadre.

do $$
declare
  v_staff     uuid;
  v_reg       uuid;
  v_ses       uuid;
  v_ses_prop  boolean := false;
  v_var_a     uuid;
  v_var_b     uuid;
  v_sku_b     text;
  v_precio_a  bigint;
  v_stock_a   int;
  v_stock_b   int;
  v_tienda    uuid;
  v_res       jsonb;
  v_res2      jsonb;
  v_order     uuid;
  v_antes     int;
  v_ordenes   int;
  v_rep       text := '';
  v_err       text;
begin
  -- ── Hacernos pasar por una cajera ───────────────────────────────────────
  -- `is_staff()` sólo mira el claim `user_role` del JWT, y en el SQL Editor no
  -- hay JWT. Se inyecta a mano. `set local` muere con la transacción.
  select p.id into v_staff
    from profiles p join roles r on r.id = p.role_id
   where r.key in ('cajero','admin','gerente') limit 1;
  if v_staff is null then
    raise exception 'PRUEBA NO CORRIÓ: no hay ningún perfil de personal';
  end if;
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_staff, 'user_role', 'cajero')::text, true);

  -- ── Dos piezas distintas con existencias ────────────────────────────────
  select id into v_tienda from inventory_locations where key = 'tienda';
  select sl.variant_id, v.price_cents, sl.quantity - sl.reserved
    into v_var_a, v_precio_a, v_stock_a
    from stock_levels sl
    join product_variants v on v.id = sl.variant_id
    join products pr on pr.id = v.product_id
   where sl.location_id = v_tienda
     and sl.quantity - sl.reserved >= 1
     and coalesce(pr.track_inventory, true)
     and v.price_cents > 0
   order by sl.quantity - sl.reserved desc
   limit 1;
  if v_var_a is null then
    raise exception 'PRUEBA NO CORRIÓ: no hay ninguna pieza con existencias';
  end if;

  -- La segunda, SIN existencias: es la que va a tronar la venta a propósito.
  select sl.variant_id, v.sku, sl.quantity - sl.reserved
    into v_var_b, v_sku_b, v_stock_b
    from stock_levels sl
    join product_variants v on v.id = sl.variant_id
    join products pr on pr.id = v.product_id
   where sl.location_id = v_tienda
     and sl.quantity - sl.reserved <= 0
     and coalesce(pr.track_inventory, true)
     and sl.variant_id <> v_var_a
   limit 1;

  -- ── Un turno de caja ────────────────────────────────────────────────────
  select id, register_id into v_ses, v_reg from cash_sessions where status = 'open' limit 1;
  if v_ses is null then
    select id into v_reg from cash_registers limit 1;
    if v_reg is null then
      raise exception 'PRUEBA NO CORRIÓ: no hay ninguna caja registrada';
    end if;
    insert into cash_sessions (register_id, cashier_id, opening_float_cents, status)
    values (v_reg, v_staff, 0, 'open') returning id into v_ses;
    v_ses_prop := true;
  end if;
  v_rep := v_rep || format('turno %s (%s) · pieza %s a %s centavos · stock %s',
                           left(v_ses::text, 8),
                           case when v_ses_prop then 'de prueba' else 'ya abierto' end,
                           left(v_var_a::text, 8), v_precio_a, v_stock_a);

  -- ── 1 y 2. Venta normal ─────────────────────────────────────────────────
  v_res := pos_apply_sale(jsonb_build_object(
    'session_id', v_ses,
    'items',    jsonb_build_array(jsonb_build_object('variant_id', v_var_a, 'qty', 1)),
    'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', v_precio_a))
  ));

  if (v_res->>'ok')::boolean is not true then
    raise exception 'PRUEBA FALLÓ (1): la venta normal no salió ok · %', v_res;
  end if;
  select id into v_order from orders where order_number = v_res#>>'{ticket,orderNumber}';
  if v_order is null then
    raise exception 'PRUEBA FALLÓ (1): no se encuentra la orden %', v_res#>>'{ticket,orderNumber}';
  end if;

  if (select count(*) from order_items where order_id = v_order) <> 1 then
    raise exception 'PRUEBA FALLÓ (1): la orden no tiene exactamente una partida';
  end if;
  if (select count(*) from payments where order_id = v_order) <> 1 then
    raise exception 'PRUEBA FALLÓ (1): la orden no tiene exactamente un pago';
  end if;
  if (select count(*) from cash_movements where reference_id = v_order) <> 1 then
    raise exception 'PRUEBA FALLÓ (1): la venta no quedó en el corte — es la falla vieja';
  end if;
  if (select count(*) from inventory_movements where reference_id = v_order) <> 1 then
    raise exception 'PRUEBA FALLÓ (1): no se movió el inventario';
  end if;
  if (select quantity - reserved from stock_levels
       where variant_id = v_var_a and location_id = v_tienda) <> v_stock_a - 1 then
    raise exception 'PRUEBA FALLÓ (1): el stock no bajó en exactamente 1';
  end if;

  if (v_res#>>'{ticket,subtotal}')::bigint + (v_res#>>'{ticket,tax}')::bigint
     <> (v_res#>>'{ticket,total}')::bigint then
    raise exception 'PRUEBA FALLÓ (2): subtotal + IVA no da el total · %', v_res->'ticket';
  end if;
  v_rep := v_rep || format(E'\n  1 · venta normal: orden %s, caja y stock al día — OK',
                           v_res#>>'{ticket,orderNumber}');
  v_rep := v_rep || format(E'\n  2 · IVA: %s + %s = %s — OK',
                           v_res#>>'{ticket,subtotal}', v_res#>>'{ticket,tax}',
                           v_res#>>'{ticket,total}');

  -- ── 3. Atomicidad: una venta que truena a media captura ──────────────────
  -- Es la prueba que importa. Hoy este caso deja el stock de la primera pieza
  -- descontado y la orden borrada.
  if v_var_b is null then
    v_rep := v_rep || E'\n  3 · atomicidad: SALTADA (no hay ninguna pieza agotada para forzar el fallo)';
  else
    v_antes := (select quantity - reserved from stock_levels
                 where variant_id = v_var_a and location_id = v_tienda);
    select count(*) into v_ordenes from orders;
    begin
      perform pos_apply_sale(jsonb_build_object(
        'session_id', v_ses,
        'items', jsonb_build_array(
          jsonb_build_object('variant_id', v_var_a, 'qty', 1),
          jsonb_build_object('variant_id', v_var_b, 'qty', 1)),
        'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', 1))
      ));
      raise exception 'PRUEBA FALLÓ (3): la venta sin stock NO falló, y debía fallar';
    exception when sqlstate 'TK001' or sqlstate 'TK000' then
      v_err := sqlerrm;
    end;

    if (select quantity - reserved from stock_levels
         where variant_id = v_var_a and location_id = v_tienda) <> v_antes then
      raise exception 'PRUEBA FALLÓ (3): quedó stock descontado de la primera pieza';
    end if;
    if (select count(*) from orders) <> v_ordenes then
      raise exception 'PRUEBA FALLÓ (3): quedó una orden huérfana';
    end if;
    v_rep := v_rep || format(E'\n  3 · atomicidad: falló limpio («%s») y no dejó nada — OK', v_err);
  end if;

  -- ── 4. Idempotencia ─────────────────────────────────────────────────────
  declare
    v_dev  uuid;
    v_op   text := 'prueba-' || gen_random_uuid()::text;
    v_n    int;
  begin
    select id into v_dev from devices limit 1;
    if v_dev is null then
      v_rep := v_rep || E'\n  4 · idempotencia: SALTADA (no hay ningún equipo registrado)';
    else
      v_res := pos_apply_sale(jsonb_build_object(
        'session_id', v_ses, 'device_id', v_dev, 'client_op_id', v_op,
        'items',    jsonb_build_array(jsonb_build_object('variant_id', v_var_a, 'qty', 1)),
        'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', v_precio_a))
      ));
      v_res2 := pos_apply_sale(jsonb_build_object(
        'session_id', v_ses, 'device_id', v_dev, 'client_op_id', v_op,
        'items',    jsonb_build_array(jsonb_build_object('variant_id', v_var_a, 'qty', 1)),
        'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', v_precio_a))
      ));

      if (v_res2->>'duplicate')::boolean is not true then
        raise exception 'PRUEBA FALLÓ (4): la segunda vez no se marcó como repetida · %', v_res2;
      end if;
      if v_res2#>>'{ticket,orderNumber}' <> v_res#>>'{ticket,orderNumber}' then
        raise exception 'PRUEBA FALLÓ (4): la repetida devolvió otro folio (% vs %)',
          v_res2#>>'{ticket,orderNumber}', v_res#>>'{ticket,orderNumber}';
      end if;
      select count(*) into v_n from orders
       where order_number = v_res#>>'{ticket,orderNumber}';
      if v_n <> 1 then
        raise exception 'PRUEBA FALLÓ (4): se registraron % ventas con el mismo client_op_id', v_n;
      end if;
      -- 4b. Un renglón que dejó un intento fallido del POS web tiene que poder
      -- reintentarse: si no, esa venta queda imposible de cobrar para siempre.
      update sync_queue set status = 'error', error = 'falla simulada',
             payload = payload - 'applied_order_id'
       where device_id = v_dev and client_op_id = v_op;
      v_res2 := pos_apply_sale(jsonb_build_object(
        'session_id', v_ses, 'device_id', v_dev, 'client_op_id', v_op,
        'items',    jsonb_build_array(jsonb_build_object('variant_id', v_var_a, 'qty', 1)),
        'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', v_precio_a))
      ));
      if (v_res2->>'ok')::boolean is not true or (v_res2->>'duplicate')::boolean then
        raise exception 'PRUEBA FALLÓ (4b): no se pudo reintentar una venta que nunca se aplicó · %', v_res2;
      end if;

      v_rep := v_rep || format(E'\n  4 · idempotencia: dos llamadas, una venta (%s) — OK',
                               v_res#>>'{ticket,orderNumber}');
      v_rep := v_rep || format(E'\n  4b · reintento de una fallida del POS web: se cobró (%s) — OK',
                               v_res2#>>'{ticket,orderNumber}');
    end if;
  end;

  -- ── 5. Turno cerrado → turno abierto de la misma caja ───────────────────
  declare
    v_cerrado uuid;
  begin
    insert into cash_sessions (register_id, cashier_id, opening_float_cents, status, closed_at)
    values (v_reg, v_staff, 0, 'closed', now()) returning id into v_cerrado;

    v_res := pos_apply_sale(jsonb_build_object(
      'session_id', v_cerrado,
      'items',    jsonb_build_array(jsonb_build_object('variant_id', v_var_a, 'qty', 1)),
      'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', v_precio_a))
    ));
    if (v_res->>'session_moved')::boolean is not true then
      raise exception 'PRUEBA FALLÓ (5): no se marcó que la venta cambió de turno · %', v_res;
    end if;
    if (select cash_session_id from orders
         where order_number = v_res#>>'{ticket,orderNumber}') <> v_ses then
      raise exception 'PRUEBA FALLÓ (5): la venta no entró al turno abierto de la misma caja';
    end if;
    v_rep := v_rep || E'\n  5 · turno cerrado: la venta entró al turno abierto de la misma caja — OK';
  end;

  -- ── Fin ─────────────────────────────────────────────────────────────────
  -- Este raise es el que deshace TODO lo de arriba. No quitarlo.
  raise exception E'PRUEBA OK · todo se deshizo, no quedó nada en la base.\n  %', v_rep;
end $$;
