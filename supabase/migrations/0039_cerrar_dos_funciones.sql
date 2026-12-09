-- 0039 · Cerrar dos funciones SECURITY DEFINER que quedaron abiertas
--
-- Las dos salieron al revisar, después de aplicar la 0038, quién puede llamar
-- cada función `security definer` del esquema público. Vale dejar escrito el
-- método, porque es la consulta que hay que repetir cada vez que se agregue una:
--
--   select p.proname,
--          has_function_privilege('anon', p.oid, 'execute') as anon,
--          has_function_privilege('authenticated', p.oid, 'execute') as autenticado
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.prosecdef;
--
-- ── 1) cash_en_caja ──────────────────────────────────────────────────────────
-- La 0038 la cerró con `revoke all ... from public` y eso NO alcanzó: Supabase
-- otorga `execute` directo a `anon`, `authenticated` y `service_role` sobre las
-- funciones nuevas del esquema público, y un `revoke` a PUBLIC no toca una
-- concesión nominal. O sea que quedó llamable con la llave anónima —que va
-- dentro del bundle de la tienda, es pública a propósito— y, siendo `security
-- definer`, se salta la RLS: con el uuid de un turno en la mano decía cuánto
-- efectivo hay en ese cajón.
--
-- El uuid no se adivina, así que no era un hueco explotable de inmediato; pero
-- una función `definer` al alcance de `anon` deja de ser teórica en cuanto un
-- uuid se asoma en una URL, un CSV o un correo.
revoke all on function public.cash_en_caja(uuid) from anon, authenticated;

-- Las guardas de la 0038 sólo sirven como trigger —llamadas a mano revientan
-- con «can only be called as a trigger»—, pero no hay razón para dejarlas
-- expuestas.
revoke all on function public.guarda_movimiento_de_caja() from anon, authenticated;
revoke all on function public.guarda_resguardo() from anon, authenticated;
revoke all on function public.guarda_gasto() from anon, authenticated;

-- ── 2) pos_sale_ticket ──────────────────────────────────────────────────────
-- Éste viene de la 0037. Es `security definer` y se otorgó a `authenticated`
-- para que la cajera pueda reimprimir, pero NO revisaba quién llama. Y
-- `authenticated` no es sólo el personal: cada clienta de Rewards entra con
-- Auth y es `authenticated` igual. Con el uuid de una orden ajena podía leer su
-- ticket completo —piezas, SKU, importes, descuento y formas de pago— saltándose
-- la RLS de `orders`, `order_items` y `payments`.
--
-- La guarda es `is_staff()` dentro del cuerpo, no quitar la concesión, porque
-- `pos_apply_sale()` la llama para armar el ticket de la venta que acaba de
-- aplicar. Ahí `is_staff()` sigue siendo verdadero: el claim del JWT no cambia
-- al entrar a una función `definer`, y `pos_apply_sale` ya exigió personal en su
-- primera línea.
--
-- Para quien no es personal devuelve NULL, igual que para una orden que no
-- existe: no confirma ni desmiente que el uuid sea real.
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
  from orders o
 where o.id = p_order
   and is_staff();
$$;
