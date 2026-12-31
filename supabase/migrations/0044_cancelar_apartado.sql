-- ============================================================================
-- 0044 · Cancelar un apartado con la sesión del personal
-- ============================================================================
-- El admin cancelaba apartados desde el servidor de la web con la llave de
-- servicio: cambiaba el estado y luego liberaba la reserva de cada pieza con
-- release_reserved, que desde la 0031 sólo puede llamar service_role. Con la
-- sesión de la cajera (caja de escritorio) eso fallaba, y además eran pasos
-- sueltos: si se caía a la mitad, el apartado quedaba cancelado con las piezas
-- todavía apartadas, sin poder venderse.
--
-- Aquí va todo en una transacción y con candado sobre el apartado: dos equipos
-- no pueden cancelarlo (ni entregarlo) a la vez. Sólo se libera lo que de verdad
-- se apartó: piezas con control de inventario (igual que pos_layaway_create).
-- El dinero abonado no se toca: la devolución, si la hay, se hace en caja.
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

revoke all on function public.pos_layaway_cancel(jsonb) from public, anon;
grant execute on function public.pos_layaway_cancel(jsonb) to authenticated, service_role;
