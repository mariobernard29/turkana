-- Prueba de 0049 (pos_sale_cash). Se deshace sola: termina con una excepción
-- 'PRUEBA OK', así que nada de lo que crea se queda. Usa una caja propia,
-- desactivada, y folios propios ('ZZ-0049-…') para no gastar números de ticket.
--
-- Qué comprueba, con `set local role authenticated` y rol de cajera:
--   1. Pago mixto (débito + efectivo): guarda recibido, cambio y billetes.
--   2. Una segunda llamada no cambia lo guardado.
--   3. Billetes que no suman lo recibido: se guarda sin billetes.
--   4. Lo recibido menos que lo cobrado: se rechaza.
--   5. Una venta sin efectivo: se rechaza.
--   6. Sin sesión de personal: se rechaza.
do $prueba$
declare
  v_staff uuid;
  v_reg   uuid;
  v_s     uuid;
  v_o1    uuid;
  v_o2    uuid;
  v_o3    uuid;
  r       jsonb;
  ok      boolean;
begin
  select p.id into v_staff from profiles p join roles ro on ro.id = p.role_id
   where p.is_active and p.deleted_at is null limit 1;

  insert into cash_registers (name, is_active) values ('zz prueba 0049', false) returning id into v_reg;
  insert into cash_sessions (register_id, cashier_id, opening_float_cents, status)
  values (v_reg, v_staff, 0, 'open') returning id into v_s;

  insert into orders (order_number, channel, status, total_cents, cash_session_id)
  values ('ZZ-0049-1', 'pos', 'completed', 125000, v_s) returning id into v_o1;
  insert into payments (order_id, method, amount_cents, status) values
    (v_o1, 'debit', 80000, 'completed'), (v_o1, 'cash', 45000, 'completed');

  insert into orders (order_number, channel, status, total_cents, cash_session_id)
  values ('ZZ-0049-2', 'pos', 'completed', 30000, v_s) returning id into v_o2;
  insert into payments (order_id, method, amount_cents, status) values (v_o2, 'cash', 30000, 'completed');

  insert into orders (order_number, channel, status, total_cents, cash_session_id)
  values ('ZZ-0049-3', 'pos', 'completed', 30000, v_s) returning id into v_o3;
  insert into payments (order_id, method, amount_cents, status) values (v_o3, 'credit_card', 30000, 'completed');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_staff, 'user_role', 'cajero')::text, true);
  set local role authenticated;

  -- 1
  r := pos_sale_cash('{"order_number":"ZZ-0049-1","received_cents":50000,"bills":[50000]}');
  if (r->>'change_cents')::bigint <> 5000 or r->'bills' <> '[50000]'::jsonb then
    raise exception 'FALLA 1: %', r;
  end if;
  reset role;
  select raw->'efectivo' into r from payments where order_id = v_o1 and method = 'cash';
  if r <> '{"received_cents":50000,"change_cents":5000,"bills":[50000]}'::jsonb then
    raise exception 'FALLA 1 (guardado): %', r;
  end if;
  if exists (select 1 from payments where order_id = v_o1 and method = 'debit' and raw is not null) then
    raise exception 'FALLA 1: tocó el pago con débito';
  end if;
  set local role authenticated;

  -- 2
  r := pos_sale_cash('{"order_number":"ZZ-0049-1","received_cents":100000,"bills":[100000]}');
  if not (r->>'ya_estaba')::boolean or (r->>'received_cents')::bigint <> 50000 then
    raise exception 'FALLA 2: %', r;
  end if;

  -- 3
  r := pos_sale_cash('{"order_number":"ZZ-0049-2","received_cents":50000,"bills":[20000]}');
  if (r->>'change_cents')::bigint <> 20000 or r ? 'bills' then
    raise exception 'FALLA 3: %', r;
  end if;

  -- 4
  ok := false;
  begin
    perform pos_sale_cash('{"order_number":"ZZ-0049-1x","received_cents":10}');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA 4a: folio inexistente aceptado'; end if;
  reset role;
  update payments set raw = null where order_id = v_o2;
  set local role authenticated;
  ok := false;
  begin
    perform pos_sale_cash('{"order_number":"ZZ-0049-2","received_cents":20000}');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA 4: aceptó recibir menos de lo cobrado'; end if;

  -- 5
  ok := false;
  begin
    perform pos_sale_cash('{"order_number":"ZZ-0049-3","received_cents":30000}');
  exception when others then ok := true;
  end;
  if not ok then raise exception 'FALLA 5: aceptó una venta sin efectivo'; end if;

  -- 6
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;
  ok := false;
  begin
    perform pos_sale_cash('{"order_number":"ZZ-0049-2","received_cents":30000}');
  exception when others then ok := true;
  end;
  reset role;
  if not ok then raise exception 'FALLA 6: aceptó sin sesión de personal'; end if;

  raise exception 'PRUEBA OK';
end
$prueba$;
