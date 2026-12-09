-- 0043 · Apartados, fiado, cambios y los avisos de la cola sin conexión, en la base
--
-- POR QUÉ
-- El resto de la Fase 3 (docs/separacion-pos-escritorio.md): lo que la caja hace
-- además de cobrar y cortar, para que tampoco necesite la llave de servicio.
-- Hoy son server actions que encadenan RPC e inserts sueltos y compensan a mano:
--
--   · Crear un apartado inserta el apartado, sus piezas, reserva cada pieza,
--     cobra el anticipo y lo anota en caja, en cinco pasos. Si el anticipo o la
--     caja fallan, el apartado queda creado y con piezas reservadas, y la
--     pantalla dice "error": la cajera lo vuelve a intentar y aparta dos veces.
--   · Un abono (de apartado o de fiado) pasa por `pay_layaway`/`pay_credit` y
--     DESPUÉS se anota en caja. Si lo segundo falla, la clienta queda con el
--     abono a su favor y el corte nunca lo ve.
--   · Entregar un apartado libera la reserva y descuenta pieza por pieza; si
--     falla la tercera, las dos primeras ya salieron del inventario, la orden ya
--     existe, y el apartado sigue "activo".
--   · Un cambio descuenta la pieza nueva, reingresa la devuelta y anota la
--     diferencia en caja, sin transacción. Si la caja rechaza la diferencia (el
--     turno se cerró), el inventario ya se movió.
--
-- Aquí cada operación es una función: una transacción, o queda todo o nada.
-- Por dentro usan los mismos RPC de siempre (`pay_layaway`, `pay_credit`,
-- `reserve_stock`, `release_reserved`, `decrement_stock`), que siguen cerrados
-- para `authenticated` (0031): sólo se alcanzan a través de estas funciones.
--
-- CON EL JWT DE LA CAJERA
-- Como 0037 y 0042: `security definer`, `is_staff()` primero, la responsable
-- sale de `auth.uid()`. SQLSTATE: 'TK000' validación, 'TK001' existencias,
-- 'TK002' guarda de caja, '42501' sin permiso. Los mensajes son para la cajera.
--
-- LO QUE NO ESTÁ AQUÍ
-- · Clientes, impresión y asistencia no necesitan función: la RLS ya deja al
--   personal escribir `customers` y `print_jobs`, y la asistencia tiene su Edge
--   Function (`attendance`), porque el PIN se verifica con scrypt.
-- · Los comprobantes: la función devuelve los datos y el cliente los arma, igual
--   que hoy.

-- ── Partidas: la misma regla que la venta ────────────────────────────────────
-- Nombre "Producto · Talla 7", precio con IVA, y si la pieza lleva inventario.
-- Es la traducción de `buildLineItems` que ya usa `pos_apply_sale` (0037),
-- puesta aparte para que el apartado nombre la pieza igual que la venta.
create or replace function public.pos_partidas(p_items jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_lines jsonb;
begin
  if exists (select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
              where coalesce((e.value->>'qty')::int, 0) <= 0) then
    raise exception 'Cantidad inválida' using errcode = 'TK000';
  end if;

  select coalesce(jsonb_agg(l order by ord), '[]'::jsonb) into v_lines
  from (
    select e.ord,
           jsonb_build_object(
             'variant_id',       v.id,
             'sku',              v.sku,
             'name',             pr.name || case when nullif(v.attributes->>'talla', '') is not null
                                                 then ' · Talla ' || (v.attributes->>'talla')
                                                 else '' end,
             'unit_price_cents', v.price_cents,
             'quantity',         (e.val->>'qty')::int,
             'total_cents',      v.price_cents * (e.val->>'qty')::int,
             'tracks',           coalesce(pr.track_inventory, true)
           ) as l
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality as e(val, ord)
      join product_variants v on v.id = (e.val->>'variant_id')::uuid
      join products pr        on pr.id = v.product_id
  ) s;

  if jsonb_array_length(v_lines) <> jsonb_array_length(coalesce(p_items, '[]'::jsonb)) then
    raise exception 'Producto no encontrado' using errcode = 'TK000';
  end if;
  return v_lines;
end;
$$;

-- Los métodos con que entra dinero a un abono o anticipo (los que aceptan
-- `layaway_payments` y `credit_transactions`, sin el 'card' viejo).
create or replace function public.pos_metodo_de_abono(p_method text)
returns text
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_method is null or p_method not in ('cash', 'debit', 'credit_card', 'amex', 'transfer') then
    raise exception 'Forma de pago inválida' using errcode = 'TK000';
  end if;
  return p_method;
end;
$$;

-- El turno al que va a entrar dinero tiene que existir y seguir abierto. Lo
-- revisa también la guarda de la 0038, pero ésa dispara al anotar en caja, y
-- `pay_layaway`/`pay_credit` escriben el abono ANTES: con un turno que no
-- existe, la cajera vería un error de llave foránea en lugar de este mensaje.
create or replace function public.pos_turno_abierto(p_session uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_estado text;
begin
  select status into v_estado from cash_sessions where id = p_session;
  if v_estado is null then
    raise exception 'El turno de caja no existe' using errcode = 'TK002';
  end if;
  if v_estado <> 'open' then
    raise exception 'Ese turno de caja ya se cerró' using errcode = 'TK002';
  end if;
end;
$$;

-- ── Apartado: crear ──────────────────────────────────────────────────────────
-- p: {session_id, customer_id, items[{variant_id, qty}], anticipo_cents, method, due_date?}
-- →  {ok, layaway_id, folio, created_at, total, anticipo, lines[], customer{full_name, phone}}
create or replace function public.pos_layaway_create(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff    uuid := auth.uid();
  v_ses      uuid := nullif(p->>'session_id', '')::uuid;
  v_cli      uuid := nullif(p->>'customer_id', '')::uuid;
  v_lines    jsonb;
  v_total    bigint;
  v_anticipo bigint;
  v_method   text;
  v_lay      uuid;
  v_folio    text;
  v_creado   timestamptz;
  f          record;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_cli is null or not exists (select 1 from customers where id = v_cli) then
    raise exception 'El apartado requiere un cliente' using errcode = 'TK000';
  end if;
  if jsonb_array_length(coalesce(p->'items', '[]'::jsonb)) = 0 then
    raise exception 'Agrega piezas al apartado' using errcode = 'TK000';
  end if;

  v_lines := pos_partidas(p->'items');
  select coalesce(sum((l->>'total_cents')::bigint), 0) into v_total from jsonb_array_elements(v_lines) l;
  if v_total <= 0 then
    raise exception 'Total inválido' using errcode = 'TK000';
  end if;
  v_anticipo := greatest(0, least(v_total, coalesce((p->>'anticipo_cents')::bigint, 0)));
  if v_anticipo > 0 then
    v_method := pos_metodo_de_abono(p->>'method');
    perform pos_turno_abierto(v_ses);
  end if;

  insert into layaways (customer_id, variant_id, total_cents, paid_cents, status, due_date, created_by)
  values (v_cli,
          -- Se conserva variant_id cuando es una sola pieza (compatibilidad).
          case when jsonb_array_length(v_lines) = 1 then (v_lines->0->>'variant_id')::uuid end,
          v_total, 0, 'active', nullif(p->>'due_date', '')::date, v_staff)
  returning id, folio, created_at into v_lay, v_folio, v_creado;

  insert into layaway_items (layaway_id, variant_id, sku, name, unit_price_cents, quantity, total_cents)
  select v_lay, (l->>'variant_id')::uuid, l->>'sku', l->>'name',
         (l->>'unit_price_cents')::bigint, (l->>'quantity')::int, (l->>'total_cents')::bigint
    from jsonb_array_elements(v_lines) l;

  -- Sin compensación: si una pieza no alcanza, se deshace todo, reservas incluidas.
  for f in select (l->>'variant_id')::uuid as variant_id, l->>'sku' as sku,
                  (l->>'quantity')::int as quantity, (l->>'tracks')::boolean as tracks
             from jsonb_array_elements(v_lines) l
  loop
    if f.tracks then
      begin
        perform reserve_stock(f.variant_id, 'tienda', f.quantity);
      exception when others then
        if sqlerrm like '%STOCK_INSUFICIENTE%' then
          raise exception 'Sin stock disponible para %', f.sku using errcode = 'TK001';
        end if;
        raise;
      end;
    end if;
  end loop;

  -- El anticipo entra a caja con su método real; la guarda de la 0038 rechaza
  -- un turno cerrado y entonces no queda ni el apartado.
  if v_anticipo > 0 then
    perform pay_layaway(v_lay, v_anticipo, v_method, v_ses, v_staff);
    insert into cash_movements (session_id, type, method, amount_cents, reference_id, reference_type, notes, created_by)
    values (v_ses, 'in', v_method, v_anticipo, v_lay, 'layaway', 'Anticipo de apartado', v_staff);
  end if;

  return jsonb_build_object(
    'ok', true, 'layaway_id', v_lay,
    'folio', coalesce(v_folio, 'AP-' || upper(left(v_lay::text, 8))),
    'created_at', v_creado, 'total', v_total, 'anticipo', v_anticipo,
    'lines', (select jsonb_agg(jsonb_build_object('name', l->>'name', 'quantity', (l->>'quantity')::int,
                                                  'total_cents', (l->>'total_cents')::bigint))
                from jsonb_array_elements(v_lines) l),
    'customer', (select jsonb_build_object('full_name', full_name, 'phone', phone) from customers where id = v_cli));
end;
$$;

-- ── Apartado: abono ──────────────────────────────────────────────────────────
-- p: {session_id, layaway_id, amount_cents, method}
-- →  {ok, applied, remaining, folio, total, paid, due_date, customer}
create or replace function public.pos_layaway_payment(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff    uuid := auth.uid();
  v_ses      uuid := nullif(p->>'session_id', '')::uuid;
  v_lay      uuid := nullif(p->>'layaway_id', '')::uuid;
  v_monto    bigint := coalesce((p->>'amount_cents')::bigint, 0);
  v_method   text;
  v_aplicado bigint;
  l          record;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_monto <= 0 then
    raise exception 'Importe inválido' using errcode = 'TK000';
  end if;
  v_method := pos_metodo_de_abono(p->>'method');
  perform pos_turno_abierto(v_ses);

  begin
    -- El RPC topa el abono al saldo pendiente y devuelve lo aplicado.
    v_aplicado := pay_layaway(v_lay, v_monto, v_method, v_ses, v_staff);
  exception when others then
    if sqlerrm like '%APARTADO_LIQUIDADO%' then
      raise exception 'El apartado ya está liquidado' using errcode = 'TK000';
    elsif sqlerrm like '%APARTADO_NO_%' then
      raise exception 'Apartado no disponible' using errcode = 'TK000';
    end if;
    raise;
  end;

  insert into cash_movements (session_id, type, method, amount_cents, reference_id, reference_type, notes, created_by)
  values (v_ses, 'in', v_method, v_aplicado, v_lay, 'layaway', 'Abono de apartado', v_staff);

  select la.folio, la.total_cents, la.paid_cents, la.due_date, c.full_name into l
    from layaways la left join customers c on c.id = la.customer_id where la.id = v_lay;

  return jsonb_build_object(
    'ok', true, 'applied', v_aplicado, 'remaining', greatest(0, l.total_cents - l.paid_cents),
    'folio', coalesce(l.folio, 'AP-' || upper(left(v_lay::text, 8))),
    'total', l.total_cents, 'paid', l.paid_cents, 'due_date', l.due_date,
    'customer', coalesce(l.full_name, '—'));
end;
$$;

-- ── Apartado: entrega ────────────────────────────────────────────────────────
-- p: {session_id, layaway_id}  →  {ok, order_number, lines[], subtotal, tax, total}
--
-- Se convierte en venta y sale del inventario. El dinero YA entró como abonos,
-- así que no hay movimiento de caja (el corte lo marca como apartado liquidado).
create or replace function public.pos_layaway_convert(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff  uuid := auth.uid();
  v_ses    uuid := nullif(p->>'session_id', '')::uuid;
  v_lay    uuid := nullif(p->>'layaway_id', '')::uuid;
  l        record;
  v_lines  jsonb;
  v_base   bigint;
  v_tax    bigint;
  v_order  uuid;
  v_folio  text;
  f        record;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;

  -- Candado: dos equipos no pueden entregar el mismo apartado.
  select customer_id, variant_id, total_cents, paid_cents, status into l
    from layaways where id = v_lay for update;
  if not found or l.status <> 'active' then
    raise exception 'Apartado no disponible' using errcode = 'TK000';
  end if;
  if l.paid_cents < l.total_cents then
    raise exception 'Aún hay saldo pendiente por abonar' using errcode = 'TK000';
  end if;

  -- La venta entra al corte de este turno: tiene que seguir abierto.
  perform pos_turno_abierto(v_ses);

  -- Partidas del apartado (los viejos traen una sola por el backfill).
  select coalesce(jsonb_agg(jsonb_build_object(
           'variant_id', li.variant_id, 'sku', li.sku, 'name', li.name,
           'unit_price_cents', li.unit_price_cents, 'quantity', li.quantity,
           'total_cents', li.total_cents,
           'tracks', coalesce(pr.track_inventory, true)) order by li.created_at), '[]'::jsonb)
    into v_lines
    from layaway_items li
    left join product_variants v on v.id = li.variant_id
    left join products pr on pr.id = v.product_id
   where li.layaway_id = v_lay;
  if jsonb_array_length(v_lines) = 0 then
    v_lines := jsonb_build_array(jsonb_build_object(
      'variant_id', l.variant_id, 'sku', 'APARTADO', 'name', 'Apartado',
      'unit_price_cents', l.total_cents, 'quantity', 1, 'total_cents', l.total_cents,
      'tracks', l.variant_id is not null));
  end if;

  -- Precios con IVA incluido, igual que en la venta normal.
  v_base := round(l.total_cents / 1.16);
  v_tax := l.total_cents - v_base;

  insert into orders (channel, status, customer_id, subtotal_cents, tax_cents, total_cents,
                      cash_session_id, created_by, notes)
  values ('pos', 'completed', l.customer_id, v_base, v_tax, l.total_cents, v_ses, v_staff,
          'Apartado liquidado — cobrado en abonos previos')
  returning id, order_number into v_order, v_folio;

  insert into order_items (order_id, variant_id, sku, name, unit_price_cents, quantity, total_cents)
  select v_order, nullif(x->>'variant_id', '')::uuid, x->>'sku', x->>'name',
         (x->>'unit_price_cents')::bigint, (x->>'quantity')::int, (x->>'total_cents')::bigint
    from jsonb_array_elements(v_lines) x;

  insert into payments (order_id, method, amount_cents, status)
  values (v_order, 'layaway', l.total_cents, 'completed');

  -- Liberar la reserva ANTES de descontar: decrement_stock valida quantity - reserved.
  for f in select nullif(x->>'variant_id', '')::uuid as variant_id, x->>'sku' as sku,
                  (x->>'quantity')::int as quantity, (x->>'tracks')::boolean as tracks
             from jsonb_array_elements(v_lines) x
  loop
    continue when f.variant_id is null or not f.tracks;
    perform release_reserved(f.variant_id, 'tienda', f.quantity);
    begin
      perform decrement_stock(f.variant_id, 'tienda', f.quantity, 'layaway', v_order);
    exception when others then
      if sqlerrm like '%STOCK_INSUFICIENTE%' then
        raise exception 'Sin stock suficiente para %', f.sku using errcode = 'TK001';
      end if;
      raise;
    end;
  end loop;

  update layaways set status = 'completed', order_id = v_order where id = v_lay;

  return jsonb_build_object(
    'ok', true, 'order_number', v_folio, 'subtotal', v_base, 'tax', v_tax, 'total', l.total_cents,
    'lines', (select jsonb_agg(jsonb_build_object('name', x->>'name', 'quantity', (x->>'quantity')::int,
                                                  'total_cents', (x->>'total_cents')::bigint))
                from jsonb_array_elements(v_lines) x));
end;
$$;

-- ── Fiado: abrir cuenta ──────────────────────────────────────────────────────
-- p: {customer_id, limit_cents}  →  {ok, account_id}
create or replace function public.pos_credit_account_create(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff  uuid := auth.uid();
  v_cli    uuid := nullif(p->>'customer_id', '')::uuid;
  v_limite bigint := coalesce((p->>'limit_cents')::bigint, 0);
  v_id     uuid;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_cli is null or not exists (select 1 from customers where id = v_cli) then
    raise exception 'Selecciona un cliente' using errcode = 'TK000';
  end if;
  if v_limite < 0 then
    raise exception 'El límite no puede ser negativo' using errcode = 'TK000';
  end if;
  -- Una cuenta activa por clienta: con dos, el fiado se repartía entre ellas y
  -- el límite dejaba de significar algo.
  if exists (select 1 from credit_accounts where customer_id = v_cli and status = 'active') then
    raise exception 'Esa clienta ya tiene una cuenta de crédito activa' using errcode = 'TK000';
  end if;

  insert into credit_accounts (customer_id, limit_cents, balance_cents, status)
  values (v_cli, v_limite, 0, 'active') returning id into v_id;
  return jsonb_build_object('ok', true, 'account_id', v_id);
end;
$$;

-- ── Fiado: abono ─────────────────────────────────────────────────────────────
-- p: {session_id, account_id, amount_cents, method}
-- →  {ok, applied, remaining, limit, customer}
create or replace function public.pos_credit_payment(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff    uuid := auth.uid();
  v_ses      uuid := nullif(p->>'session_id', '')::uuid;
  v_cuenta   uuid := nullif(p->>'account_id', '')::uuid;
  v_monto    bigint := coalesce((p->>'amount_cents')::bigint, 0);
  v_method   text;
  v_aplicado bigint;
  a          record;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_monto <= 0 then
    raise exception 'Importe inválido' using errcode = 'TK000';
  end if;
  v_method := pos_metodo_de_abono(p->>'method');
  perform pos_turno_abierto(v_ses);

  begin
    v_aplicado := pay_credit(v_cuenta, v_monto, v_method, v_ses, v_staff);
  exception when others then
    if sqlerrm like '%SIN_SALDO%' then
      raise exception 'La cuenta no tiene saldo por cobrar' using errcode = 'TK000';
    elsif sqlerrm like '%CUENTA_NO_ENCONTRADA%' then
      raise exception 'Cuenta de crédito no encontrada' using errcode = 'TK000';
    end if;
    raise;
  end;

  insert into cash_movements (session_id, type, method, amount_cents, reference_id, reference_type, notes, created_by)
  values (v_ses, 'in', v_method, v_aplicado, v_cuenta, 'credit', 'Abono de crédito', v_staff);

  select ca.limit_cents, ca.balance_cents, c.full_name into a
    from credit_accounts ca left join customers c on c.id = ca.customer_id where ca.id = v_cuenta;

  return jsonb_build_object('ok', true, 'applied', v_aplicado, 'remaining', a.balance_cents,
                            'limit', a.limit_cents, 'customer', coalesce(a.full_name, '—'));
end;
$$;

-- ── Cambio de pieza ──────────────────────────────────────────────────────────
-- p: {session_id, return_variant_id, new_variant_id, qty, reason?, method}
-- →  {ok, difference}   (>0 se cobró, <0 se reembolsó)
create or replace function public.pos_register_exchange(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff   uuid := auth.uid();
  v_ses     uuid := nullif(p->>'session_id', '')::uuid;
  v_vieja   uuid := nullif(p->>'return_variant_id', '')::uuid;
  v_nueva   uuid := nullif(p->>'new_variant_id', '')::uuid;
  v_qty     int := coalesce((p->>'qty')::int, 0);
  v_method  text;
  v_p_vieja bigint;
  v_p_nueva bigint;
  v_loc     uuid;
  v_dif     bigint;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_qty <= 0 then
    raise exception 'Cantidad inválida' using errcode = 'TK000';
  end if;
  if v_vieja = v_nueva then
    raise exception 'Selecciona piezas distintas' using errcode = 'TK000';
  end if;

  select price_cents into v_p_vieja from product_variants where id = v_vieja;
  select price_cents into v_p_nueva from product_variants where id = v_nueva;
  if v_p_vieja is null or v_p_nueva is null then
    raise exception 'Pieza no encontrada' using errcode = 'TK000';
  end if;
  v_dif := (v_p_nueva - v_p_vieja) * v_qty;
  if v_dif <> 0 then
    v_method := pos_metodo_de_abono(p->>'method');
  end if;
  -- Antes de mover inventario: un cambio va siempre contra un turno abierto.
  perform pos_turno_abierto(v_ses);

  select id into v_loc from inventory_locations where key = 'tienda';
  if v_loc is null then
    raise exception 'Almacén tienda no configurado' using errcode = 'TK000';
  end if;

  -- Sale la pieza nueva (valida existencias).
  begin
    perform decrement_stock(v_nueva, 'tienda', v_qty, 'exchange', null);
  exception when others then
    if sqlerrm like '%STOCK_INSUFICIENTE%' then
      raise exception 'Sin stock de la pieza nueva' using errcode = 'TK001';
    end if;
    raise;
  end;

  -- Reingresa la devuelta.
  insert into stock_levels (variant_id, location_id, quantity)
  values (v_vieja, v_loc, v_qty)
  on conflict (variant_id, location_id) do update
    set quantity = stock_levels.quantity + excluded.quantity, updated_at = now();
  insert into inventory_movements (variant_id, location_id, type, quantity, reference_type, created_by)
  values (v_vieja, v_loc, 'devolucion', v_qty, 'exchange', v_staff);

  insert into returns (variant_id, exchange_variant_id, quantity, reason, type, refund_cents, responsible_id)
  values (v_vieja, v_nueva, v_qty, nullif(btrim(coalesce(p->>'reason', '')), ''), 'exchange',
          case when v_dif < 0 then -v_dif else 0 end, v_staff);

  -- La diferencia, a caja. La guarda de la 0038 rechaza un turno cerrado, y
  -- entonces tampoco se mueve el inventario.
  if v_dif > 0 then
    insert into cash_movements (session_id, type, method, amount_cents, created_by)
    values (v_ses, 'sale', v_method, v_dif, v_staff);
  elsif v_dif < 0 then
    insert into cash_movements (session_id, type, method, amount_cents, created_by)
    values (v_ses, 'refund', v_method, -v_dif, v_staff);
  end if;

  return jsonb_build_object('ok', true, 'difference', v_dif);
end;
$$;

-- ── Avisos de la cola sin conexión ───────────────────────────────────────────
-- p: {device_id, client_op_id, kind, session_id?, order_number?, error?,
--     payload?, created_at_iso?}
--   kind: 'movida'    — la venta entró al turno abierto de la misma caja
--         'sin_turno' — su turno cerró y la caja no tiene otro abierto
--         'stock'     — no alcanzaron las existencias
--         'error'     — cualquier otra falla
-- →  {ok}
--
-- `notifications` es de sólo lectura para el personal, a propósito: si la
-- cajera pudiera escribirla, podría mandarle al gerente cualquier aviso. Esta
-- función escribe los avisos que la cola sabe dar, con el texto puesto aquí;
-- quien llama sólo elige cuál. Y deja constancia en `sync_queue` de lo que
-- falló, para que `pos_apply_sale` lo retome al reintentar.
create or replace function public.pos_sync_aviso(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff uuid := auth.uid();
  v_dev   uuid := nullif(p->>'device_id', '')::uuid;
  v_op    text := nullif(p->>'client_op_id', '');
  v_kind  text := p->>'kind';
  v_err   text := left(nullif(p->>'error', ''), 500);
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_dev is null or v_op is null then
    raise exception 'Falta el equipo o la operación' using errcode = 'TK000';
  end if;
  if v_kind is null or v_kind not in ('movida', 'sin_turno', 'stock', 'error') then
    raise exception 'Aviso desconocido' using errcode = 'TK000';
  end if;

  -- `sync_queue.device_id` apunta a `devices`. El equipo casi siempre ya está
  -- (se registra al abrir turno), pero un aviso no puede perderse por eso.
  insert into devices (id, name, last_seen_at) values (v_dev, 'POS', now())
  on conflict (id) do nothing;

  if v_kind <> 'movida' then
    insert into sync_queue (device_id, client_op_id, operation_type, payload, client_created_at,
                            status, error, processed_at)
    values (v_dev, v_op, 'sale', coalesce(p->'payload', '{}'::jsonb),
            coalesce(nullif(p->>'created_at_iso', '')::timestamptz, now()),
            case when v_kind = 'error' then 'error' else 'conflict' end, v_err, now())
    on conflict (device_id, client_op_id) do update
      set status = excluded.status, error = excluded.error, processed_at = excluded.processed_at
      where sync_queue.status <> 'synced';
  end if;

  if v_kind = 'movida' then
    insert into notifications (type, title, body, data, target_role)
    values ('sync_conflict', 'Venta offline movida de turno',
            btrim(format('La venta %s se guardó sin conexión en un turno que ya cerró; entró al turno abierto de esa misma caja.',
                         coalesce(p->>'order_number', ''))),
            jsonb_build_object('client_op_id', v_op, 'device_id', v_dev, 'from_session', p->>'session_id'),
            'gerente');
  elsif v_kind = 'sin_turno' then
    insert into notifications (type, title, body, data, target_role)
    values ('sync_conflict', 'Venta offline sin turno',
            'Una venta guardada sin conexión no se pudo aplicar: su turno ya cerró y esa caja no tiene turno abierto. Abre la caja y vuelve a sincronizar.',
            jsonb_build_object('client_op_id', v_op, 'device_id', v_dev, 'session_id', p->>'session_id'),
            'gerente');
  elsif v_kind = 'stock' then
    insert into notifications (type, title, body, data, target_role)
    values ('sync_conflict', 'Conflicto de sincronización',
            'Venta offline sin stock suficiente — requiere revisión manual',
            jsonb_build_object('client_op_id', v_op, 'device_id', v_dev, 'error', v_err),
            'gerente');
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.pos_partidas(jsonb)              from public, anon, authenticated;
revoke all on function public.pos_metodo_de_abono(text)        from public, anon, authenticated;
revoke all on function public.pos_turno_abierto(uuid)          from public, anon, authenticated;
revoke all on function public.pos_layaway_create(jsonb)        from public, anon;
revoke all on function public.pos_layaway_payment(jsonb)       from public, anon;
revoke all on function public.pos_layaway_convert(jsonb)       from public, anon;
revoke all on function public.pos_credit_account_create(jsonb) from public, anon;
revoke all on function public.pos_credit_payment(jsonb)        from public, anon;
revoke all on function public.pos_register_exchange(jsonb)     from public, anon;
revoke all on function public.pos_sync_aviso(jsonb)            from public, anon;
grant execute on function public.pos_layaway_create(jsonb)        to authenticated, service_role;
grant execute on function public.pos_layaway_payment(jsonb)       to authenticated, service_role;
grant execute on function public.pos_layaway_convert(jsonb)       to authenticated, service_role;
grant execute on function public.pos_credit_account_create(jsonb) to authenticated, service_role;
grant execute on function public.pos_credit_payment(jsonb)        to authenticated, service_role;
grant execute on function public.pos_register_exchange(jsonb)     to authenticated, service_role;
grant execute on function public.pos_sync_aviso(jsonb)            to authenticated, service_role;
