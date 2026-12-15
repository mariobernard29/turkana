-- Prueba de 0044 (pos_layaway_cancel). Corre la migración DENTRO de la
-- transacción y termina con 'PRUEBA OK', que la deshace toda: no deja nada.
do $prueba$
declare
  v_user uuid := (select id from profiles where employee_code = '9901');
  v_var uuid; v_cust uuid; v_lay uuid; v_res0 int; v_res1 int; r jsonb;
begin
  execute $mig$
create or replace function public.pos_layaway_cancel(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lay uuid := nullif(p->>'layaway_id', '')::uuid;
  l     record;
  f     record;
  v_n   int := 0;
begin
  if not is_staff() or auth.uid() is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;

  select customer_id, variant_id, status into l from layaways where id = v_lay for update;
  if not found or l.status <> 'active' then
    raise exception 'Apartado no disponible' using errcode = 'TK000';
  end if;

  update layaways set status = 'cancelled' where id = v_lay;

  for f in
    select li.variant_id, li.quantity
      from layaway_items li
      join product_variants v on v.id = li.variant_id
      join products pr on pr.id = v.product_id
     where li.layaway_id = v_lay and coalesce(pr.track_inventory, true)
  loop
    perform release_reserved(f.variant_id, 'tienda', f.quantity);
    v_n := v_n + 1;
  end loop;

  -- Apartados viejos (antes de layaway_items): una sola pieza en layaways.
  if v_n = 0 and l.variant_id is not null
     and not exists (select 1 from layaway_items where layaway_id = v_lay) then
    perform release_reserved(l.variant_id, 'tienda', 1);
  end if;

  return jsonb_build_object('ok', true, 'customer_id', l.customer_id);
end;
$$;
  $mig$;
  revoke all on function public.pos_layaway_cancel(jsonb) from public, anon;
  grant execute on function public.pos_layaway_cancel(jsonb) to authenticated, service_role;

  -- Datos: una talla con control de inventario y una clienta cualquiera.
  select v.id into v_var from product_variants v join products p on p.id = v.product_id
   where coalesce(p.track_inventory, true) and v.is_active limit 1;
  select id into v_cust from customers limit 1;
  update stock_levels set reserved = reserved + 2
   where variant_id = v_var and location_id = (select id from inventory_locations where key = 'tienda');
  select reserved into v_res0 from stock_levels
   where variant_id = v_var and location_id = (select id from inventory_locations where key = 'tienda');
  insert into layaways (customer_id, total_cents, status) values (v_cust, 10000, 'active') returning id into v_lay;
  insert into layaway_items (layaway_id, variant_id, sku, name, unit_price_cents, quantity, total_cents)
  values (v_lay, v_var, 'X', 'Prueba', 5000, 2, 10000);

  -- C1: un cliente anónimo no puede.
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    perform pos_layaway_cancel(jsonb_build_object('layaway_id', v_lay));
    raise exception 'C1 dejó pasar a anon';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- C2: la gerente de prueba cancela y se libera lo apartado.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user, 'role', 'authenticated', 'user_role', 'gerente')::text, true);
  set local role authenticated;
  r := pos_layaway_cancel(jsonb_build_object('layaway_id', v_lay));
  reset role;
  if (r->>'ok')::boolean is not true then raise exception 'C2 no ok: %', r; end if;
  if (select status from layaways where id = v_lay) <> 'cancelled' then raise exception 'C2 sigue activo'; end if;
  select reserved into v_res1 from stock_levels
   where variant_id = v_var and location_id = (select id from inventory_locations where key = 'tienda');
  if v_res1 <> v_res0 - 2 then raise exception 'C2 reserva % -> %', v_res0, v_res1; end if;

  -- C3: cancelarlo otra vez no libera dos veces.
  set local role authenticated;
  begin
    perform pos_layaway_cancel(jsonb_build_object('layaway_id', v_lay));
    raise exception 'C3 canceló dos veces';
  exception when sqlstate 'TK000' then null;
  end;
  reset role;

  raise exception 'PRUEBA OK';
end
$prueba$;
