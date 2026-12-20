-- 0049_efectivo_recibido.sql
-- El efectivo que dio el cliente y su cambio, guardados con la venta.
--
-- El ticket que sale al cobrar ya dice «Efectivo recibido», los billetes y
-- «SU CAMBIO». Para que la reimpresión diga lo mismo, la caja lo anota justo
-- después de cobrar en `payments.raw` del pago en efectivo, bajo la clave
-- `efectivo`. Es un dato informativo: no mueve dinero, ni la caja, ni el corte.
--
-- Va en una función aparte y no dentro de pos_apply_sale para no reescribir la
-- venta (si esta anotación falla, la venta ya quedó y sólo la reimpresión sale
-- sin el cambio).
--
-- Reglas:
--   · Sólo el personal.
--   · Sólo ventas del mostrador con un pago en efectivo.
--   · El cambio lo calcula la base: recibido menos lo cobrado en efectivo. Lo
--     recibido no puede ser menos que lo cobrado, ni pasar de $50,000 de cambio.
--   · Los billetes sólo se guardan si son de denominaciones válidas y suman
--     exactamente lo recibido; si no, se guarda sin billetes.
--   · Se anota una sola vez por venta. Una segunda llamada no cambia nada (así
--     un reintento no puede corregir el dato después del hecho).
--
-- p: { "order_number": "TK-000123", "received_cents": 50000, "bills": [50000] }

create or replace function public.pos_sale_cash(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folio    text   := nullif(trim(p->>'order_number'), '');
  v_recibido bigint := nullif(p->>'received_cents', '')::bigint;
  v_order    uuid;
  v_pago     uuid;
  v_cobrado  bigint;
  v_raw      jsonb;
  v_bills    jsonb := null;
  v_cambio   bigint;
begin
  if not is_staff() then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_folio is null or v_recibido is null then
    raise exception 'Faltan el folio o el efectivo recibido';
  end if;

  select o.id into v_order
    from orders o
   where o.order_number = v_folio and o.channel = 'pos' and o.deleted_at is null;
  if v_order is null then
    raise exception 'No existe la venta %', v_folio;
  end if;

  -- El pago en efectivo de esa venta. pos_apply_sale junta todo el efectivo en
  -- un solo pago; si hubiera más de uno, se usa el primero.
  select pa.id, pa.amount_cents, pa.raw into v_pago, v_cobrado, v_raw
    from payments pa
   where pa.order_id = v_order and pa.method = 'cash' and pa.status = 'completed'
   order by pa.created_at, pa.id
   limit 1
   for update;
  if v_pago is null then
    raise exception 'La venta % no tiene pago en efectivo', v_folio;
  end if;

  -- Ya anotado: no se toca.
  if v_raw ? 'efectivo' then
    return jsonb_build_object('ok', true, 'ya_estaba', true) || (v_raw->'efectivo');
  end if;

  if v_recibido < v_cobrado then
    raise exception 'Lo recibido (%) es menos que lo cobrado en efectivo (%)', v_recibido, v_cobrado;
  end if;
  v_cambio := v_recibido - v_cobrado;
  if v_cambio > 5000000 then
    raise exception 'El cambio no puede pasar de $50,000';
  end if;

  if jsonb_typeof(p->'bills') = 'array' and jsonb_array_length(p->'bills') between 1 and 100
     and not exists (
       select 1 from jsonb_array_elements(p->'bills') b
        where jsonb_typeof(b) <> 'number'
           or (b #>> '{}') not in ('2000', '5000', '10000', '20000', '50000', '100000')
     )
     and (select sum((b #>> '{}')::bigint) from jsonb_array_elements(p->'bills') b) = v_recibido
  then
    v_bills := p->'bills';
  end if;

  update payments
     set raw = coalesce(raw, '{}'::jsonb) || jsonb_build_object('efectivo', jsonb_strip_nulls(jsonb_build_object(
           'received_cents', v_recibido,
           'change_cents', v_cambio,
           'bills', v_bills)))
   where id = v_pago;

  return jsonb_strip_nulls(jsonb_build_object('ok', true, 'received_cents', v_recibido, 'change_cents', v_cambio, 'bills', v_bills));
end;
$$;

revoke all on function public.pos_sale_cash(jsonb) from public, anon;
grant execute on function public.pos_sale_cash(jsonb) to authenticated, service_role;
