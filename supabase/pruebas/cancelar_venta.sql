-- Prueba de 0046 (pos_sale_cancel y pos_sale_update_payments). Se deshace sola:
-- termina con una excepción 'PRUEBA OK', así que nada de lo que crea se queda.
-- Usa una caja propia ('zz prueba 0046'), desactivada, para no chocar con los
-- turnos de verdad, y folios propios para no gastar números de ticket.
do $prueba$
declare
  v_admin uuid;
  v_ger   uuid := (select id from profiles where employee_code = '9901');
  v_reg   uuid;
  v_s1    uuid;
  v_s2    uuid;
  v_var   uuid;
  v_q0    int;
  v_q     int;
  v_o1    uuid;
  v_o2    uuid;
  r       jsonb;
  n       int;
  ok      boolean;
  msg     text;
begin
  select pr.id into v_admin
    from profiles pr join roles ro on ro.id = pr.role_id
   where ro.key in ('admin', 'super_admin') and pr.is_active and pr.deleted_at is null
   limit 1;
  select s.variant_id, s.quantity into v_var, v_q0
    from stock_levels s
    join inventory_locations l on l.id = s.location_id and l.key = 'tienda'
    join product_variants v on v.id = s.variant_id
    join products p on p.id = v.product_id
   where coalesce(p.track_inventory, true) and s.quantity > 0
   limit 1;

  insert into cash_registers (name, is_active) values ('zz prueba 0046', false) returning id into v_reg;
  insert into cash_sessions (register_id, cashier_id, opening_float_cents, status)
  values (v_reg, v_admin, 0, 'open') returning id into v_s1;

  insert into orders (order_number, channel, status, total_cents, cash_session_id)
  values ('ZZ-0046-1', 'pos', 'completed', 1000, v_s1) returning id into v_o1;
  insert into order_items (order_id, variant_id, sku, name, unit_price_cents, quantity, total_cents)
  values (v_o1, v_var, 'ZZ', 'prueba', 1000, 1, 1000);
  insert into payments (order_id, method, amount_cents, status)
  values (v_o1, 'cash', 600, 'completed'), (v_o1, 'debit', 400, 'completed');
  insert into cash_movements (session_id, type, method, amount_cents, reference_id, reference_type)
  values (v_s1, 'sale', 'cash', 600, v_o1, 'order'), (v_s1, 'sale', 'debit', 400, v_o1, 'order');

  -- A) Una gerente no puede.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_ger, 'role', 'authenticated', 'user_role', 'gerente')::text, true);
  set local role authenticated;
  ok := false;
  begin
    perform pos_sale_cancel(jsonb_build_object('order_id', v_o1, 'reason', 'x'));
  exception when insufficient_privilege then ok := true;
  end;
  reset role;
  if not ok then raise exception 'A: dejó cancelar a una gerente'; end if;

  -- B) Un admin corrige las formas de pago.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated', 'user_role', 'admin')::text, true);
  set local role authenticated;
  msg := null;
  begin
    perform pos_sale_update_payments(jsonb_build_object('order_id', v_o1,
      'splits', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', 900))));
  exception when others then msg := sqlerrm;
  end;
  if coalesce(msg, '') not like '%no coincide%' then raise exception 'B1: aceptó un desglose que no suma (%)', msg; end if;
  r := pos_sale_update_payments(jsonb_build_object('order_id', v_o1,
    'splits', jsonb_build_array(jsonb_build_object('method', 'transfer', 'amount_cents', 1000))));
  reset role;
  select count(*) into n from payments where order_id = v_o1 and method = 'transfer' and amount_cents = 1000 and status = 'completed';
  if n <> 1 or (select count(*) from payments where order_id = v_o1) <> 1 then raise exception 'B2: pagos'; end if;
  select count(*) into n from cash_movements where reference_id = v_o1 and type = 'sale' and method = 'transfer' and amount_cents = 1000;
  if n <> 1 or (select count(*) from cash_movements where reference_id = v_o1) <> 1 then raise exception 'B3: caja'; end if;

  -- C) Cancela con el turno abierto: el cobro se deshace y la pieza vuelve.
  set local role authenticated;
  r := pos_sale_cancel(jsonb_build_object('order_id', v_o1, 'reason', 'prueba'));
  reset role;
  if not (r->>'open_turn')::boolean or (r->>'restored')::int <> 1 then raise exception 'C1: %', r; end if;
  if exists (select 1 from cash_movements where reference_id = v_o1) then raise exception 'C2: quedó dinero en caja'; end if;
  if exists (select 1 from payments where order_id = v_o1 and status <> 'refunded') then raise exception 'C3: pagos'; end if;
  if (select status from orders where id = v_o1) <> 'cancelled'
     or (select cash_session_id from orders where id = v_o1) is not null then raise exception 'C4: venta'; end if;
  select quantity into v_q from stock_levels s join inventory_locations l on l.id = s.location_id and l.key = 'tienda' where s.variant_id = v_var;
  if v_q <> v_q0 + 1 then raise exception 'C5: inventario % -> %', v_q0, v_q; end if;
  if not exists (select 1 from inventory_movements where reference_id = v_o1 and type = 'devolucion' and quantity = 1) then raise exception 'C6: movimiento'; end if;
  if not exists (select 1 from audit_logs where entity_id = v_o1 and action = 'order.cancel' and actor_id = v_admin) then raise exception 'C7: bitácora'; end if;
  set local role authenticated;
  msg := null;
  begin
    perform pos_sale_cancel(jsonb_build_object('order_id', v_o1, 'reason', 'otra vez'));
  exception when others then msg := sqlerrm;
  end;
  reset role;
  if coalesce(msg, '') not like '%ya está cancelada%' then raise exception 'C8: %', msg; end if;

  -- D) Turno cerrado, desde el servidor (llave de servicio + actor_id).
  insert into orders (order_number, channel, status, total_cents, cash_session_id)
  values ('ZZ-0046-2', 'pos', 'completed', 500, v_s1) returning id into v_o2;
  insert into payments (order_id, method, amount_cents, status) values (v_o2, 'cash', 500, 'completed');
  insert into cash_movements (session_id, type, method, amount_cents, reference_id, reference_type)
  values (v_s1, 'sale', 'cash', 500, v_o2, 'order');
  update cash_sessions set status = 'closed', closed_at = now() where id = v_s1;

  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
  msg := null;
  begin
    perform pos_sale_cancel(jsonb_build_object('order_id', v_o2, 'reason', 'prueba', 'actor_id', v_admin));
  exception when others then msg := sqlerrm;
  end;
  reset role;
  if coalesce(msg, '') not like '%Abre zz prueba 0046%' then raise exception 'D1: %', msg; end if;

  insert into cash_sessions (register_id, cashier_id, opening_float_cents, status)
  values (v_reg, v_admin, 0, 'open') returning id into v_s2;
  set local role service_role;
  r := pos_sale_cancel(jsonb_build_object('order_id', v_o2, 'reason', 'prueba', 'actor_id', v_admin));
  reset role;
  if (r->>'open_turn')::boolean or (r->>'refund_cents')::bigint <> 500 then raise exception 'D2: %', r; end if;
  if not exists (select 1 from cash_movements where session_id = v_s2 and reference_id = v_o2 and type = 'refund' and method = 'cash' and amount_cents = 500) then raise exception 'D3: reembolso'; end if;
  if not exists (select 1 from cash_movements where session_id = v_s1 and reference_id = v_o2 and type = 'sale') then raise exception 'D4: tocó el corte cerrado'; end if;
  if (select cash_session_id from orders where id = v_o2) <> v_s1 then raise exception 'D5: venta movida de turno'; end if;

  -- E) La llave de servicio sin actor no pasa.
  set local role service_role;
  ok := false;
  begin
    perform pos_sale_update_payments(jsonb_build_object('order_id', v_o2, 'splits', '[]'::jsonb));
  exception when insufficient_privilege then ok := true;
  end;
  reset role;
  if not ok then raise exception 'E: pasó sin actor'; end if;

  raise exception 'PRUEBA OK';
end
$prueba$;
