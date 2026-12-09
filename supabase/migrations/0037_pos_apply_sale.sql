-- 0037 · La venta del mostrador, en una sola transacción
--
-- Reemplaza a `applySale()` + `chargeSale()` + el cuerpo de `processSyncBatch()`
-- de apps/web/app/pos/actions.ts. Ver docs/separacion-pos-escritorio.md.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- POR QUÉ
--
-- Hoy una venta son 12 idas y vueltas a PostgREST desde el servidor, sin
-- transacción, con compensación escrita a mano. Eso ya falla, hoy, antes de
-- cualquier cambio de arquitectura:
--
--   · Si `decrement_stock` falla en la TERCERA línea de un ticket de cinco, el
--     código borra la orden y revierte el crédito, pero NO devuelve el stock de
--     las dos primeras. El inventario queda corto y nadie se entera.
--   · `order_items`, `service_sales` y `audit_logs` se insertan sin revisar el
--     error. Si fallan, la orden queda sin renglones.
--   · Si el insert a `cash_movements` falla, la venta queda registrada y FUERA
--     del corte. El único recurso es el mensaje "avisa a administración".
--   · `processSyncBatch` consulta `sync_queue.status` y DESPUÉS aplica la venta.
--     Dos pestañas, o el vaciado de 15 s solapándose consigo mismo, pueden
--     duplicar una venta hecha sin conexión.
--
-- Aquí los cuatro desaparecen por construcción: es una función, o sea una
-- transacción. O queda todo o no queda nada. Y el apuntado en `sync_queue`
-- ocurre DENTRO de esa misma transacción, así que el índice único
-- (device_id, client_op_id) pasa a ser el candado de idempotencia en vez de un
-- chequeo optimista.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- CÓMO SE HABLA CON ELLA
--
-- Entra un jsonb y sale un jsonb. Los errores salen como EXCEPCIÓN, no como
-- `{ok:false}`: es lo que hace que la transacción se deshaga. Quien la llama
-- traduce la excepción a `{ok:false, error}`, que es la forma que ya tiene
-- `SaleResult` en TypeScript.
--
--   SQLSTATE 'TK000' → error de validación, el mensaje es para la cajera
--   SQLSTATE 'TK001' → conflicto de existencias (el POS lo marca como 'conflict')
--   SQLSTATE '42501' → sin permiso
--
-- Las llaves del jsonb de salida están en minúsculas con guion bajo salvo
-- `orderNumber` y `discountCents`, que van en camelCase a propósito: así el
-- objeto encaja tal cual en el tipo `SaleResult["ticket"]` que ya existe y no
-- hay que tocar la interfaz del POS ni el armado del ticket.
--
-- Entrada:
--   {
--     "session_id":    uuid,            -- turno de caja (obligatorio)
--     "device_id":     uuid|null,       -- equipo que cobró
--     "client_op_id":  text|null,       -- si viene, la llamada es idempotente
--     "created_at_iso": text|null,      -- cuándo se cobró (ventas sin conexión)
--     "items":    [ { "variant_id": uuid, "qty": int } ],
--     "services": [ { "concept": text, "description": text|null,
--                     "amount_cents": bigint } ],
--     "payments": [ { "method": text, "amount_cents": bigint } ],
--     "customer_id": uuid|null,
--     "discount": { "cents": bigint, "authorized_by": text, "concept": text }|null,
--     "credit":   { "due_date": date, "authorized_by": text, "notes": text }|null
--   }
--
-- Salida:
--   {
--     "ok": true,
--     "duplicate": bool,       -- ya se había aplicado con ese client_op_id
--     "session_moved": bool,   -- entró a otro turno de la misma caja
--     "ticket": { "orderNumber", "items":[{name,sku,quantity,total_cents}],
--                 "subtotal", "tax", "total", "discountCents",
--                 "payments":[{method,amount_cents}] }
--   }
--
-- Lo que NO hace, y sigue siendo del lado de la aplicación: avisar por correo,
-- la alerta de existencias bajas (`checkLowStockAfterSale`) y la notificación de
-- "venta movida de turno". Todo eso sale de la red y no tiene nada que hacer
-- dentro de una transacción de base de datos.
--
-- Pega y ejecuta en: Supabase → SQL Editor. Idempotente (CREATE OR REPLACE).

-- ─────────────────────────────────────────────────────────────────────────────
-- El ticket de una orden YA guardada. Se usa sólo cuando una venta llega
-- repetida (mismo client_op_id): así la cajera ve el ticket en vez de un error
-- que no sabría interpretar. El camino normal NO pasa por aquí, porque aquí hay
-- que ordenar las partidas por nombre —`order_items` no guarda la posición— y en
-- una reimpresión eso da igual, pero en el ticket original no.
create or replace function public.pos_sale_ticket(p_order uuid)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object('ticket', jsonb_build_object(
    'orderNumber',   o.order_number,
    'subtotal',      o.subtotal_cents,
    'tax',           o.tax_cents,
    'total',         o.total_cents,
    'discountCents', o.discount_cents,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', oi.name, 'sku', oi.sku,
               'quantity', oi.quantity, 'total_cents', oi.total_cents)
             order by oi.is_service, oi.name)
        from order_items oi where oi.order_id = o.id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('method', pa.method, 'amount_cents', pa.amount_cents)
             order by pa.created_at)
        from payments pa where pa.order_id = o.id and pa.status = 'completed'), '[]'::jsonb)
  ))
  from orders o where o.id = p_order;
$$;

create or replace function public.pos_apply_sale(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_tax           constant numeric := 0.16;   -- los precios llevan IVA incluido
  c_limite_rew    constant bigint  := 100000; -- $1,000 si no hay ajuste
  c_limite_cred   constant bigint  := 500000; -- $5,000 si no hay ajuste

  v_staff         uuid := auth.uid();
  v_client_op     text := nullif(p->>'client_op_id', '');
  v_device        uuid := nullif(p->>'device_id', '')::uuid;
  v_session       uuid := nullif(p->>'session_id', '')::uuid;
  v_customer      uuid := nullif(p->>'customer_id', '')::uuid;
  v_created       timestamptz := coalesce(nullif(p->>'created_at_iso', '')::timestamptz, now());

  v_tienda        uuid;
  v_ticket_items  jsonb;
  v_items         jsonb := coalesce(p->'items', '[]'::jsonb);
  v_services      jsonb;
  v_lines         jsonb;
  v_payments      jsonb;

  v_moved         boolean := false;
  v_prev_order    uuid;
  v_reg           uuid;
  v_estado        text;

  v_goods         bigint := 0;
  v_discount      bigint := 0;
  v_net           bigint;
  v_base          bigint;
  v_tax           bigint;
  v_paid          bigint;
  v_rewards       bigint;
  v_credit        bigint;
  v_tope          bigint;
  v_saldo         bigint;

  v_cuenta        uuid;
  v_limite        bigint;
  v_balance       bigint;
  v_disponible    bigint;
  v_forzar        boolean := nullif(btrim(coalesce(p#>>'{credit,authorized_by}', '')), '') is not null;

  v_order         uuid;
  v_folio         text;
  v_notas         text;
  v_n_items       int;
  f               record;
begin
  -- ── Permiso ───────────────────────────────────────────────────────────────
  if not is_staff() then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;

  -- ── Idempotencia ──────────────────────────────────────────────────────────
  -- El apuntado va ANTES de todo y dentro de esta transacción. Si otra llamada
  -- con el mismo (device_id, client_op_id) ya pasó por aquí, el índice único la
  -- detiene y devolvemos el resultado de entonces en vez de cobrar dos veces.
  if v_client_op is not null then
    if v_device is null then
      raise exception 'Una venta con client_op_id necesita device_id' using errcode = 'TK000';
    end if;

    -- 'pending', no 'processing': el CHECK de la tabla sólo admite pending,
    -- synced, error y conflict. Dentro de esta transacción nadie más lo ve.
    insert into sync_queue (device_id, client_op_id, operation_type, payload, status, client_created_at)
    values (v_device, v_client_op, 'sale', p, 'pending', v_created)
    on conflict (device_id, client_op_id) do nothing;

    if not found then
      -- Ya había renglón. El `for update` hace dos cosas: espera a que termine
      -- otra llamada que lo tenga tomado, y vuelve a leer la versión más nueva
      -- después de esperar. Sin él, dos vaciados del outbox a la vez leerían los
      -- dos el estado viejo y cobrarían dos veces.
      select (payload->>'applied_order_id')::uuid, status
        into v_prev_order, v_estado
        from sync_queue
       where device_id = v_device and client_op_id = v_client_op
         for update;

      if v_prev_order is not null then
        return pos_sale_ticket(v_prev_order) || jsonb_build_object('ok', true, 'duplicate', true);
      end if;

      if v_estado = 'synced' then
        -- Se aplicó por el camino viejo, que no apuntaba cuál orden quedó. No
        -- se puede devolver el ticket y NO se puede volver a cobrar.
        raise exception 'Esa venta ya se aplicó antes. Búscala en el corte antes de volver a cobrarla.'
          using errcode = 'TK000';
      end if;

      -- 'pending', 'error' o 'conflict': el renglón lo dejó un intento que
      -- NUNCA se aplicó —el POS web los deja así cuando una venta falla, y se
      -- quedan—. Si aquí se rechazara, esa venta quedaría imposible de
      -- reintentar para siempre. Se retoma el renglón y se cobra.
      update sync_queue
         set payload = p, status = 'pending', error = null, processed_at = null,
             client_created_at = v_created
       where device_id = v_device and client_op_id = v_client_op;
    end if;
  end if;

  -- ── Turno de caja ─────────────────────────────────────────────────────────
  -- Una venta guardada sin conexión puede llegar con el turno ya cerrado: el
  -- corte viejo ya se imprimió y se mandó por correo, no se puede tocar. En ese
  -- caso entra al turno ABIERTO DE LA MISMA CAJA, nunca al de otra.
  select register_id, status into v_reg, v_estado
    from cash_sessions where id = v_session;
  if v_reg is null then
    raise exception 'El turno de caja no existe' using errcode = 'TK000';
  end if;
  if v_estado <> 'open' then
    select id into v_session from cash_sessions
      where register_id = v_reg and status = 'open' limit 1;
    if v_session is null then
      raise exception 'El turno de esa caja ya cerró y no hay otro abierto' using errcode = 'TK000';
    end if;
    v_moved := true;
  end if;

  -- ── Partidas ──────────────────────────────────────────────────────────────
  -- `with ordinality` conserva el orden en que la cajera capturó el ticket: es
  -- el orden en que se imprime.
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
      from jsonb_array_elements(v_items) with ordinality as e(val, ord)
      join product_variants v on v.id = (e.val->>'variant_id')::uuid
      join products pr        on pr.id = v.product_id
  ) s;

  v_n_items := jsonb_array_length(v_items);
  if jsonb_array_length(v_lines) <> v_n_items then
    raise exception 'Producto no encontrado' using errcode = 'TK000';
  end if;
  if exists (select 1 from jsonb_array_elements(v_items) e where coalesce((e.value->>'qty')::int, 0) <= 0) then
    raise exception 'Cantidad inválida' using errcode = 'TK000';
  end if;

  -- Servicios (perforaciones, ajustes): no tocan inventario.
  select coalesce(jsonb_agg(e.value order by e.ord), '[]'::jsonb) into v_services
    from jsonb_array_elements(coalesce(p->'services', '[]'::jsonb)) with ordinality as e(value, ord)
   where nullif(btrim(coalesce(e.value->>'concept', '')), '') is not null
     and coalesce((e.value->>'amount_cents')::bigint, 0) > 0;

  if v_n_items = 0 and jsonb_array_length(v_services) = 0 then
    raise exception 'El ticket está vacío' using errcode = 'TK000';
  end if;

  -- ── Existencias: comprobación previa, sólo para poder nombrar la pieza ────
  -- La comprobación que vale es la de `decrement_stock`, que bloquea el renglón
  -- (FOR UPDATE). Ésta existe para decir QUÉ pieza falta en vez de un
  -- 'STOCK_INSUFICIENTE' pelón, y corre en la misma transacción, así que una
  -- carrera entre las dos termina en rollback, no en inventario torcido.
  select id into v_tienda from inventory_locations where key = 'tienda';
  if v_tienda is null then
    raise exception 'Almacén tienda no configurado' using errcode = 'TK000';
  end if;

  for f in select (l->>'variant_id')::uuid as variant_id, l->>'sku' as sku,
                  (l->>'quantity')::int as quantity, (l->>'tracks')::boolean as tracks
             from jsonb_array_elements(v_lines) as l
  loop
    if f.tracks then
      select greatest(0, quantity - reserved) into v_saldo
        from stock_levels where variant_id = f.variant_id and location_id = v_tienda;
      if coalesce(v_saldo, 0) < f.quantity then
        raise exception 'Sin stock suficiente para %', f.sku using errcode = 'TK001';
      end if;
    end if;
  end loop;

  -- ── Importes ──────────────────────────────────────────────────────────────
  select coalesce(sum((l->>'total_cents')::bigint), 0) into v_goods
    from jsonb_array_elements(v_lines) as l;
  select v_goods + coalesce(sum((s->>'amount_cents')::bigint), 0) into v_goods
    from jsonb_array_elements(v_services) as s;

  -- El descuento no puede comerse más que la mercancía.
  v_discount := greatest(0, least(coalesce((p#>>'{discount,cents}')::bigint, 0), v_goods));
  v_net  := v_goods - v_discount;
  -- Precios con IVA INCLUIDO: se desglosa la base y el IVA contenido del neto.
  -- Aquí es `numeric`, o sea exacto; el TypeScript lo hacía en coma flotante.
  -- Puede diferir en un centavo en un caso de frontera, y cuando difiera, el
  -- que tiene razón es éste.
  v_base := round(v_net::numeric / (1 + c_tax));
  v_tax  := v_net - v_base;

  -- ── Pagos ─────────────────────────────────────────────────────────────────
  select coalesce(jsonb_agg(e.value order by e.ord), '[]'::jsonb) into v_payments
    from jsonb_array_elements(coalesce(p->'payments', '[]'::jsonb)) with ordinality as e(value, ord)
   where coalesce((e.value->>'amount_cents')::bigint, 0) > 0;

  select coalesce(sum((y->>'amount_cents')::bigint), 0) into v_paid
    from jsonb_array_elements(v_payments) as y;
  if v_paid <> v_net then
    raise exception 'El pago no coincide con el total' using errcode = 'TK000';
  end if;

  select coalesce(sum((y->>'amount_cents')::bigint), 0) into v_rewards
    from jsonb_array_elements(v_payments) as y where y->>'method' = 'rewards';
  select coalesce(sum((y->>'amount_cents')::bigint), 0) into v_credit
    from jsonb_array_elements(v_payments) as y where y->>'method' = 'credit';

  -- Rewards: cliente, tope por compra y saldo. Se valida ANTES de escribir nada.
  if v_rewards > 0 then
    if v_customer is null then
      raise exception 'El pago con Rewards requiere un cliente' using errcode = 'TK000';
    end if;
    select coalesce(value::bigint, c_limite_rew) into v_tope
      from app_settings where key = 'rewards_max_redeem_cents';
    v_tope := coalesce(v_tope, c_limite_rew);
    if v_rewards > v_tope then
      raise exception 'Máximo % en Rewards por compra', round(v_tope / 100.0) using errcode = 'TK000';
    end if;
    select coalesce(balance_cents, 0) into v_saldo
      from customer_rewards where customer_id = v_customer;
    if coalesce(v_saldo, 0) < v_rewards then
      raise exception 'Saldo de Rewards insuficiente' using errcode = 'TK000';
    end if;
  end if;

  -- Fiado: cliente, cuenta activa y límite. Igual, antes de escribir.
  if v_credit > 0 then
    if v_customer is null then
      raise exception 'El fiado requiere un cliente' using errcode = 'TK000';
    end if;

    select id, limit_cents, balance_cents into v_cuenta, v_limite, v_balance
      from credit_accounts
     where customer_id = v_customer and status = 'active'
     order by created_at desc limit 1;

    if v_cuenta is null then
      if exists (select 1 from credit_accounts where customer_id = v_customer) then
        raise exception 'La cuenta de crédito del cliente está suspendida' using errcode = 'TK000';
      end if;
      select coalesce(value::bigint, c_limite_cred) into v_limite
        from app_settings where key = 'credit_default_limit_cents';
      v_limite := coalesce(v_limite, c_limite_cred);
      insert into credit_accounts (customer_id, limit_cents, balance_cents, status)
      values (v_customer, v_limite, 0, 'active')
      returning id into v_cuenta;
      v_balance := 0;
    end if;

    v_disponible := v_limite - v_balance;
    if v_credit > v_disponible and not v_forzar then
      raise exception 'Excede el límite de crédito · disponible %  — requiere autorización',
        to_char(v_disponible / 100.0, 'FM999999990.00') using errcode = 'TK000';
    end if;
  end if;

  -- ── La orden ──────────────────────────────────────────────────────────────
  if v_discount > 0 then
    v_notas := btrim('Descuento ' || coalesce(p#>>'{discount,concept}', '') ||
                     ' — autorizó ' || coalesce(p#>>'{discount,authorized_by}', ''));
  end if;

  insert into orders (channel, status, customer_id, subtotal_cents, tax_cents, total_cents,
                      discount_cents, notes, cash_session_id, device_id, created_by)
  values ('pos', 'completed', v_customer, v_base, v_tax, v_net,
          v_discount, v_notas, v_session, v_device, v_staff)
  returning id, order_number into v_order, v_folio;

  insert into order_items (order_id, variant_id, sku, name, unit_price_cents, quantity, total_cents, is_service)
  select v_order, (l->>'variant_id')::uuid, l->>'sku', l->>'name',
         (l->>'unit_price_cents')::bigint, (l->>'quantity')::int, (l->>'total_cents')::bigint, false
    from jsonb_array_elements(v_lines) as l;

  insert into order_items (order_id, variant_id, sku, name, unit_price_cents, quantity, total_cents, is_service)
  select v_order, null, 'SERVICIO', s->>'concept',
         (s->>'amount_cents')::bigint, 1, (s->>'amount_cents')::bigint, true
    from jsonb_array_elements(v_services) as s;

  insert into service_sales (order_id, concept, description, amount_cents, created_by)
  select v_order, s->>'concept', nullif(s->>'description', ''), (s->>'amount_cents')::bigint, v_staff
    from jsonb_array_elements(v_services) as s;

  if v_discount > 0 then
    insert into audit_logs (actor_id, action, entity_type, entity_id, after)
    values (v_staff, 'order.discount', 'orders', v_order,
            jsonb_build_object('discount_cents', v_discount,
                               'authorized_by', p#>>'{discount,authorized_by}',
                               'concept', p#>>'{discount,concept}'));
  end if;

  -- ── Fiado ─────────────────────────────────────────────────────────────────
  if v_credit > 0 then
    perform charge_credit(v_cuenta, v_order, v_credit,
                          nullif(p#>>'{credit,due_date}', '')::date,
                          v_session, v_staff, v_forzar,
                          nullif(p#>>'{credit,notes}', ''));
    if v_forzar then
      insert into audit_logs (actor_id, action, entity_type, entity_id, after)
      values (v_staff, 'credit.limit_override', 'credit_accounts', v_cuenta,
              jsonb_build_object('order_id', v_order, 'amount_cents', v_credit,
                                 'authorized_by', p#>>'{credit,authorized_by}'));
    end if;
  end if;

  -- ── Existencias ───────────────────────────────────────────────────────────
  -- Sin compensación: si una línea falla, se deshace la transacción completa y
  -- las líneas anteriores vuelven solas. Eso es lo que no pasaba antes.
  for f in select (l->>'variant_id')::uuid as variant_id, l->>'sku' as sku,
                  (l->>'quantity')::int as quantity, (l->>'tracks')::boolean as tracks
             from jsonb_array_elements(v_lines) as l
  loop
    if f.tracks then
      begin
        perform decrement_stock(f.variant_id, 'tienda', f.quantity, 'order', v_order);
      exception when others then
        if sqlerrm like '%STOCK_INSUFICIENTE%' then
          raise exception 'Sin stock suficiente para %', f.sku using errcode = 'TK001';
        end if;
        raise;
      end;
    end if;
  end loop;

  -- ── Pagos y caja ──────────────────────────────────────────────────────────
  insert into payments (order_id, method, amount_cents, status)
  select v_order, y->>'method', (y->>'amount_cents')::bigint, 'completed'
    from jsonb_array_elements(v_payments) as y;

  if v_rewards > 0 then
    perform redeem_rewards(v_customer, v_order, v_rewards, 'pos');
  end if;

  -- Efectivo, tarjetas y transferencia van a caja. El fiado también deja
  -- movimiento (method 'credit') para que el corte lo reporte como "fiado del
  -- turno" sin sumarlo a ningún esperado. Rewards NO: no es dinero del cajón.
  insert into cash_movements (session_id, type, method, amount_cents,
                              reference_id, reference_type, created_by)
  select v_session, 'sale', y->>'method', (y->>'amount_cents')::bigint,
         v_order, 'order', v_staff
    from jsonb_array_elements(v_payments) as y
   where y->>'method' <> 'rewards';

  -- ── Cerrar el apuntado de idempotencia ────────────────────────────────────
  if v_client_op is not null then
    update sync_queue
       set status = 'synced',
           processed_at = now(),
           error = null,
           payload = payload || jsonb_build_object('applied_order_id', v_order,
                                                   'session_moved', v_moved)
     where device_id = v_device and client_op_id = v_client_op;
  end if;

  -- ── El ticket ─────────────────────────────────────────────────────────────
  -- Se arma con `v_lines` y `v_services`, NO leyendo `order_items` de vuelta,
  -- porque esas dos conservan el orden en que la cajera capturó el ticket y la
  -- tabla no: `order_items` no tiene columna de posición, así que releerla
  -- obligaría a ordenar por nombre y las partidas saldrían impresas en otro
  -- orden del que se capturaron. Es lo que nota una cajera al comparar el
  -- ticket con la pantalla.
  select coalesce(jsonb_agg(t order by ord), '[]'::jsonb) into v_ticket_items
  from (
    select ord, jsonb_build_object('name', l->>'name', 'sku', l->>'sku',
                                   'quantity', (l->>'quantity')::int,
                                   'total_cents', (l->>'total_cents')::bigint) as t
      from jsonb_array_elements(v_lines) with ordinality as e(l, ord)
    union all
    select jsonb_array_length(v_lines) + ord,
           jsonb_build_object('name', sv->>'concept', 'sku', 'SERVICIO',
                              'quantity', 1,
                              'total_cents', (sv->>'amount_cents')::bigint)
      from jsonb_array_elements(v_services) with ordinality as e2(sv, ord)
  ) z;

  return jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'session_moved', v_moved,
    'ticket', jsonb_build_object(
      'orderNumber',   v_folio,
      'items',         v_ticket_items,
      'subtotal',      v_base,
      'tax',           v_tax,
      'total',         v_net,
      'discountCents', v_discount,
      'payments', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'method', y->>'method',
                 'amount_cents', (y->>'amount_cents')::bigint) order by ord), '[]'::jsonb)
          from jsonb_array_elements(v_payments) with ordinality as e3(y, ord))
    ));
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────────
-- Permisos.
--
-- Las dos quedan llamables por el personal con su propio token: eso es lo que
-- permite que mañana el punto de venta de escritorio y la caja del iPad cobren
-- sin la llave de servicio. El privilegio no sale de la base: `is_staff()` y
-- `has_permission()` se evalúan adentro, y los RPC de dinero que esto usa
-- (decrement_stock, charge_credit, redeem_rewards) siguen revocados a
-- `authenticated` desde la 0031 — sólo se alcanzan desde aquí.
revoke all on function public.pos_apply_sale(jsonb) from public, anon;
revoke all on function public.pos_sale_ticket(uuid) from public, anon;
grant execute on function public.pos_apply_sale(jsonb) to authenticated, service_role;
grant execute on function public.pos_sale_ticket(uuid) to authenticated, service_role;
