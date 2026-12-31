-- ============================================================================
-- 0046 · Cancelar una venta y corregir sus formas de pago, en la base
-- ============================================================================
-- El admin hacía las dos cosas desde el servidor de la web con la llave de
-- servicio, en una decena de pasos sueltos: borrar o reembolsar el dinero en
-- caja, deshacer el fiado (reverse_credit_charge, que desde la 0031 sólo llama
-- service_role), devolver Rewards, regresar las piezas al inventario y marcar la
-- venta. Si algo fallaba a la mitad, la caja y el inventario quedaban
-- descuadrados sin que nadie se enterara. La caja de escritorio, además, no
-- tiene esa llave.
--
-- Aquí cada operación es UNA transacción con candado sobre la venta, y la usan
-- las dos: la caja de escritorio con la sesión de quien entró, y la web con la
-- llave de servicio (que dice quién hace el cambio en `actor_id`, porque ahí no
-- hay sesión de usuario). En los dos casos el rol se lee de `profiles`: sólo
-- administradores, igual que antes.
--
-- Mismas reglas que tenía la web:
--  · Sólo ventas de tienda (las de Stripe se manejan en su panel) y no canceladas.
--  · La entrega de un apartado no se cancela aquí: es una devolución en el POS.
--  · Turno de la venta abierto: se borran sus movimientos de caja y el corte
--    queda como si no hubiera pasado. Turno cerrado: se registra el reembolso en
--    el turno abierto de la MISMA caja (el dinero salió de ese cajón), sin tocar
--    el corte ya entregado.
--  · Corregir formas de pago: sólo con el turno abierto, sin Rewards, fiado ni
--    apartado, y el desglose tiene que sumar el total.

-- Quién hace el cambio: la sesión, o el `actor_id` que manda el servidor.
create or replace function public.pos_actor_admin(p jsonb)
returns table (actor uuid, full_name text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id   uuid := auth.uid();
  v_rol  text;
  v_name text;
begin
  if v_id is null and coalesce(auth.role(), '') = 'service_role' then
    v_id := nullif(p->>'actor_id', '')::uuid;
  end if;
  if v_id is null then
    raise exception 'Sin sesión del personal' using errcode = '42501';
  end if;

  select r.key, pr.full_name into v_rol, v_name
    from profiles pr join roles r on r.id = pr.role_id
   where pr.id = v_id and pr.is_active and pr.deleted_at is null;
  if v_rol is null or v_rol not in ('super_admin', 'admin') then
    raise exception 'Solo administradores pueden hacer este cambio' using errcode = '42501';
  end if;

  return query select v_id, v_name;
end;
$$;

revoke all on function public.pos_actor_admin(jsonb) from public, anon, authenticated;

-- ── Cancelar venta ───────────────────────────────────────────────────────────
create or replace function public.pos_sale_cancel(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid;
  v_name    text;
  v_order   uuid := nullif(p->>'order_id', '')::uuid;
  v_reason  text := btrim(coalesce(p->>'reason', ''));
  o         record;
  v_open    boolean := false;
  v_refund  bigint;
  v_rewards bigint;
  v_reg     uuid;
  v_reg_name text;
  v_target  uuid;
  v_n_open  int;
  v_loc     uuid;
  v_restored int := 0;
  it        record;
begin
  select a.actor, a.full_name into v_actor, v_name from pos_actor_admin(p) a;

  if v_reason = '' then
    raise exception 'Indica el motivo de la cancelación' using errcode = 'TK000';
  end if;

  select id, order_number, channel, status, total_cents, cash_session_id, notes, customer_id
    into o from orders where id = v_order for update;
  if not found then raise exception 'Venta no encontrada' using errcode = 'TK000'; end if;
  if o.channel <> 'pos' then
    raise exception 'Sólo se pueden ajustar ventas de tienda (las de Stripe se manejan en su panel)' using errcode = 'TK000';
  end if;
  if o.status = 'cancelled' then raise exception 'La venta ya está cancelada' using errcode = 'TK000'; end if;

  if exists (select 1 from payments where order_id = o.id and status = 'completed' and method = 'layaway') then
    raise exception 'Es la entrega de un apartado: manéjalo como devolución en el POS' using errcode = 'TK000';
  end if;

  if o.cash_session_id is not null then
    select status = 'open' into v_open from cash_sessions where id = o.cash_session_id;
    v_open := coalesce(v_open, false);
  end if;

  select coalesce(sum(amount_cents), 0) into v_refund
    from payments where order_id = o.id and status = 'completed' and method not in ('rewards', 'credit');
  select coalesce(sum(amount_cents), 0) into v_rewards
    from payments where order_id = o.id and status = 'completed' and method = 'rewards';

  -- Turno cerrado con dinero por devolver: el turno abierto de la misma caja.
  if not v_open and v_refund > 0 then
    if o.cash_session_id is not null then
      select register_id into v_reg from cash_sessions where id = o.cash_session_id;
    end if;
    if v_reg is not null then
      select id into v_target from cash_sessions where register_id = v_reg and status = 'open';
      if v_target is null then
        select name into v_reg_name from cash_registers where id = v_reg;
        raise exception 'El turno de esta venta ya se cerró. Abre % para registrar la salida del dinero.',
          coalesce(v_reg_name, 'esa caja') using errcode = 'TK000';
      end if;
    else
      -- Sin turno identificable: sólo si hay exactamente una caja abierta.
      select count(*) into v_n_open from cash_sessions where status = 'open';
      if v_n_open = 0 then
        raise exception 'El turno de esta venta ya se cerró. Abre una caja para poder registrar la salida del dinero.' using errcode = 'TK000';
      elsif v_n_open > 1 then
        raise exception 'Hay varias cajas abiertas y esta venta no dice de cuál salió. Regístralo como devolución desde el POS.' using errcode = 'TK000';
      end if;
      select id into v_target from cash_sessions where status = 'open';
    end if;
  end if;

  -- 1) Dinero
  if v_open then
    delete from cash_movements
     where session_id = o.cash_session_id and reference_id = o.id and type = 'sale';
  elsif v_target is not null then
    -- Una fila por pago para que el reembolso baje del bucket correcto del corte.
    insert into cash_movements (session_id, type, method, amount_cents, reference_id, reference_type, created_by, notes)
    select v_target, 'refund', method, amount_cents, o.id, 'order', v_actor,
           'Cancelación de venta ' || o.order_number
      from payments
     where order_id = o.id and status = 'completed' and method not in ('rewards', 'credit') and amount_cents > 0;
  end if;

  -- 2) Fiado: se borra la deuda que generó esta venta.
  if exists (select 1 from payments where order_id = o.id and status = 'completed' and method = 'credit') then
    perform reverse_credit_charge(o.id);
  end if;

  -- 3) Rewards: se devuelve el saldo canjeado.
  if v_rewards > 0 and o.customer_id is not null then
    update customer_rewards
       set balance_cents = coalesce(balance_cents, 0) + v_rewards, updated_at = now()
     where customer_id = o.customer_id;
    insert into reward_transactions (customer_id, type, amount_cents, order_id, channel, created_by, notes)
    values (o.customer_id, 'adjust', v_rewards, o.id, 'pos', v_actor, 'Cancelación de venta ' || o.order_number);
  end if;

  -- 4) Inventario: sólo las piezas que sí descuentan stock, al almacén tienda.
  select id into v_loc from inventory_locations where key = 'tienda';
  if v_loc is not null then
    for it in
      select oi.variant_id, sum(oi.quantity)::int as qty
        from order_items oi
        join product_variants v on v.id = oi.variant_id
        join products pr on pr.id = v.product_id
       where oi.order_id = o.id and coalesce(pr.track_inventory, true)
       group by oi.variant_id
    loop
      insert into stock_levels (variant_id, location_id, quantity)
      values (it.variant_id, v_loc, it.qty)
      on conflict (variant_id, location_id)
      do update set quantity = coalesce(stock_levels.quantity, 0) + excluded.quantity, updated_at = now();
      insert into inventory_movements (variant_id, location_id, type, quantity, reference_type, reference_id, created_by, notes)
      values (it.variant_id, v_loc, 'devolucion', it.qty, 'order', o.id, v_actor, 'Cancelación de venta ' || o.order_number);
      v_restored := v_restored + it.qty;
    end loop;
  end if;

  -- 5) La venta y sus pagos.
  update payments set status = 'refunded' where order_id = o.id and status = 'completed';
  update orders set
    status = 'cancelled',
    notes = concat_ws(' · ', nullif(o.notes, ''), 'Cancelada por ' || coalesce(v_name, '') || ': ' || v_reason),
    -- Turno abierto: la venta sale del lote, no dejó rastro de dinero.
    cash_session_id = case when v_open then null else cash_session_id end
  where id = o.id;

  insert into audit_logs (actor_id, action, entity_type, entity_id, after)
  values (v_actor, 'order.cancel', 'orders', o.id, jsonb_build_object(
    'reason', v_reason, 'total_cents', o.total_cents,
    'original_session', o.cash_session_id, 'refund_session', v_target,
    'undone_in_open_turn', v_open, 'restored_items', v_restored));

  return jsonb_build_object('ok', true, 'open_turn', v_open,
    'refund_cents', case when v_open then 0 else v_refund end, 'restored', v_restored);
end;
$$;

revoke all on function public.pos_sale_cancel(jsonb) from public, anon;
grant execute on function public.pos_sale_cancel(jsonb) to authenticated, service_role;

-- ── Corregir formas de pago ──────────────────────────────────────────────────
create or replace function public.pos_sale_update_payments(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
  v_name  text;
  v_order uuid := nullif(p->>'order_id', '')::uuid;
  o       record;
  v_sum   bigint;
  v_before jsonb;
  v_after  jsonb;
  s       jsonb;
begin
  select a.actor, a.full_name into v_actor, v_name from pos_actor_admin(p) a;

  select id, channel, status, total_cents, cash_session_id
    into o from orders where id = v_order for update;
  if not found then raise exception 'Venta no encontrada' using errcode = 'TK000'; end if;
  if o.channel <> 'pos' then
    raise exception 'Sólo se pueden ajustar ventas de tienda (las de Stripe se manejan en su panel)' using errcode = 'TK000';
  end if;
  if o.status = 'cancelled' then raise exception 'La venta ya está cancelada' using errcode = 'TK000'; end if;

  -- Desglose nuevo: sólo métodos de tienda y montos positivos.
  select coalesce(jsonb_agg(jsonb_build_object('method', x->>'method', 'amount_cents', (x->>'amount_cents')::bigint)), '[]'::jsonb)
    into v_after
    from jsonb_array_elements(coalesce(p->'splits', '[]'::jsonb)) x
   where coalesce((x->>'amount_cents')::bigint, 0) > 0;
  if jsonb_array_length(v_after) = 0 then
    raise exception 'Captura al menos una forma de pago' using errcode = 'TK000';
  end if;
  for s in select * from jsonb_array_elements(v_after) loop
    if s->>'method' not in ('cash', 'debit', 'credit_card', 'amex', 'transfer') then
      raise exception 'Forma de pago no válida para tienda' using errcode = 'TK000';
    end if;
  end loop;
  select sum((x->>'amount_cents')::bigint) into v_sum from jsonb_array_elements(v_after) x;
  if v_sum <> o.total_cents then
    raise exception 'El desglose no coincide con el total de la venta' using errcode = 'TK000';
  end if;

  if exists (select 1 from payments where order_id = o.id and status = 'completed'
              and method in ('rewards', 'credit', 'layaway')) then
    raise exception 'Esta venta usó Rewards, fiado o apartado: no se puede reasignar desde aquí' using errcode = 'TK000';
  end if;
  if o.cash_session_id is null
     or coalesce((select status from cash_sessions where id = o.cash_session_id), '') <> 'open' then
    raise exception 'El corte de ese turno ya se cerró: cambiar los métodos lo descuadraría' using errcode = 'TK000';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('method', method, 'amount_cents', amount_cents)), '[]'::jsonb)
    into v_before from payments where order_id = o.id and status = 'completed';

  delete from payments where order_id = o.id;
  insert into payments (order_id, method, amount_cents, status)
  select o.id, x->>'method', (x->>'amount_cents')::bigint, 'completed' from jsonb_array_elements(v_after) x;

  delete from cash_movements where session_id = o.cash_session_id and reference_id = o.id and type = 'sale';
  insert into cash_movements (session_id, type, method, amount_cents, reference_id, reference_type, created_by, notes)
  select o.cash_session_id, 'sale', x->>'method', (x->>'amount_cents')::bigint, o.id, 'order', v_actor,
         'Formas de pago corregidas por ' || coalesce(v_name, '')
    from jsonb_array_elements(v_after) x;

  insert into audit_logs (actor_id, action, entity_type, entity_id, before, after)
  values (v_actor, 'order.payments.update', 'orders', o.id,
          jsonb_build_object('payments', v_before), jsonb_build_object('payments', v_after));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.pos_sale_update_payments(jsonb) from public, anon;
grant execute on function public.pos_sale_update_payments(jsonb) to authenticated, service_role;
