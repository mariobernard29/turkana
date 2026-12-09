-- 0038 · Guardas de caja: las reglas del cajón, en la base
--
-- POR QUÉ
-- Hoy estas reglas viven en TypeScript del servidor (app/pos/caja-actions.ts):
-- el cliente no es de confianza, pero el servidor de Vercel sí, y ahí se revisa
-- todo antes de escribir. Al mover la interfaz a la PC del mostrador, ese
-- servidor desaparece: la cajera escribe DIRECTO a PostgREST con su JWT. La base
-- pasa a ser el único árbitro, así que lo que hoy protege un `if` en TypeScript
-- tiene que protegerlo la base.
--
-- Son las mismas reglas, traducidas. Nada que el POS de hoy permita deja de
-- funcionar: lo que estas guardas rechazan es exactamente lo que el POS ya
-- rechazaba antes de escribir.
--
-- QUÉ NO ESTÁ AQUÍ, A PROPÓSITO
-- «La suma de los pagos cuadra con el total de la venta» NO se puede poner como
-- guarda de tabla todavía. El POS web inserta los pagos de una venta UNO POR UNO,
-- cada uno en su propia transacción (son server actions sueltas), así que una
-- restricción —incluso diferida— reventaría al primer pago de toda venta con
-- pagos mixtos y dejaría la tienda sin cobrar. Esa regla ya vive dentro de
-- `pos_apply_sale()` (0037), que es donde puede verse la venta completa. Cuando
-- el POS web se apague y todas las ventas pasen por ahí, se podrá además dejar
-- como restricción diferida sobre `orders`.
--
-- Los reembolsos en efectivo tampoco se guardan contra el efectivo disponible.
-- Hoy no se guardan, y con razón: si la cajera ya mandó el efectivo a la caja
-- fuerte, negarle la devolución de una pieza la dejaría atorada frente a la
-- clienta. Un retiro se puede posponer; una devolución, no.
--
-- SQLSTATE 'TK002' → guarda de caja; el mensaje es para la cajera, tal cual.

-- ── 1) Importes ──────────────────────────────────────────────────────────────
-- Un movimiento guarda la MAGNITUD; el signo lo pone `type`. Un importe cero o
-- negativo es un error de captura que descuadra el corte sin dejar rastro.
-- El precorte es la excepción: es una foto del turno, y un turno sin efectivo
-- da cero legítimamente (así están los 54 precortes que ya hay en la base).
alter table public.cash_movements
  add constraint cash_movements_importe_positivo
  check (amount_cents >= 0 and (type = 'precut' or amount_cents > 0));

alter table public.cash_drops
  add constraint cash_drops_importe_positivo check (amount_cents > 0);

alter table public.expenses
  add constraint expenses_importe_positivo check (amount_cents > 0);

-- Sin concepto, al cuadrar el corte no hay forma de saber en qué se fue el
-- dinero, y una diferencia sin explicación es justo lo que no debe pasar.
alter table public.expenses
  add constraint expenses_concepto_obligatorio check (btrim(concept) <> '');

-- ── 2) Cuánto efectivo hay en el cajón ───────────────────────────────────────
-- Traducción literal del bucket de efectivo de `computeCashTotals()`
-- (lib/cash.ts): fondo inicial, más lo que entró en efectivo, menos lo que
-- salió. Los demás métodos tienen su propio bucket en el corte y no pasan por
-- el cajón; 'credit' (fiado) y 'layaway' (apartado ya abonado) no son dinero
-- que entre hoy.
--
-- Incluye el fondo inicial, igual que `expectedCash`, porque el fondo está
-- físicamente en el cajón y se puede gastar de ahí.
create or replace function public.cash_en_caja(p_session uuid)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(s.opening_float_cents, 0) + coalesce((
           select sum(
             case
               when coalesce(m.method, 'cash') <> 'cash'          then 0
               when m.type in ('sale', 'in')                      then  m.amount_cents
               when m.type in ('refund', 'expense', 'out', 'drop') then -m.amount_cents
               else 0  -- 'precut' no mueve nada: es una foto
             end)
             from cash_movements m
            where m.session_id = s.id), 0)
    from cash_sessions s
   where s.id = p_session;
$$;

-- No es para los clientes: el POS calcula el esperado en el cliente a partir de
-- los movimientos que ya puede leer. Esta función existe para las guardas.
revoke all on function public.cash_en_caja(uuid) from public;

-- ── 3) Guardas de cada movimiento de caja ────────────────────────────────────
create or replace function public.guarda_movimiento_de_caja()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estado text;
  v_hay    bigint;
begin
  select status into v_estado from cash_sessions where id = new.session_id;

  if v_estado is null then
    raise exception 'El turno de caja no existe' using errcode = 'TK002';
  end if;

  -- Cobrar en un turno cerrado descuadra un corte que ya se imprimió y ya se
  -- mandó por correo, y nadie se entera hasta el siguiente arqueo.
  if v_estado <> 'open' then
    raise exception 'Ese turno de caja ya se cerró: anotar algo ahí descuadraría un corte ya entregado'
      using errcode = 'TK002';
  end if;

  if new.type = 'expense' and coalesce(btrim(new.notes), '') = '' then
    raise exception 'Un gasto necesita decir en qué se gastó' using errcode = 'TK002';
  end if;

  if new.type = 'in' and new.reference_type = 'manual'
     and coalesce(btrim(new.notes), '') = '' then
    raise exception 'Un ingreso a caja necesita decir por qué entró el dinero' using errcode = 'TK002';
  end if;

  -- No se puede sacar del cajón más de lo que hay: el corte quedaría en negativo
  -- y la diferencia sería imposible de explicar.
  if new.type in ('drop', 'expense', 'out') and coalesce(new.method, 'cash') = 'cash' then
    v_hay := cash_en_caja(new.session_id);
    if new.amount_cents > v_hay then
      raise exception 'En caja hay $% en efectivo', to_char(v_hay / 100.0, 'FM999999990.00')
        using errcode = 'TK002';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists cash_movements_guardas on public.cash_movements;
create trigger cash_movements_guardas
  before insert on public.cash_movements
  for each row execute function public.guarda_movimiento_de_caja();

-- ── 4) Resguardos y gastos ───────────────────────────────────────────────────
-- `createCashDrop` inserta PRIMERO en `cash_drops` y después el movimiento. Si
-- la guarda viviera sólo en el movimiento, un resguardo mayor al efectivo del
-- cajón dejaría la fila del resguardo escrita y el movimiento no: un papel que
-- el corte no ve. Por eso el resguardo se revisa en su propia tabla.
create or replace function public.guarda_resguardo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estado text;
  v_hay    bigint;
begin
  select status into v_estado from cash_sessions where id = new.session_id;
  if v_estado is null then
    raise exception 'El turno de caja no existe' using errcode = 'TK002';
  end if;
  if v_estado <> 'open' then
    raise exception 'Ese turno de caja ya se cerró' using errcode = 'TK002';
  end if;

  v_hay := cash_en_caja(new.session_id);
  if new.amount_cents > v_hay then
    raise exception 'En caja hay $% en efectivo', to_char(v_hay / 100.0, 'FM999999990.00')
      using errcode = 'TK002';
  end if;

  return new;
end;
$$;

drop trigger if exists cash_drops_guardas on public.cash_drops;
create trigger cash_drops_guardas
  before insert on public.cash_drops
  for each row execute function public.guarda_resguardo();

-- El gasto en sí ya se revisó como movimiento de caja (es el que hace cuadrar
-- el corte); aquí sólo se cuida que la fila del gasto no quede colgada de un
-- turno cerrado. `session_id` es opcional: un gasto sin turno se permite.
create or replace function public.guarda_gasto()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estado text;
begin
  if new.session_id is null then
    return new;
  end if;

  select status into v_estado from cash_sessions where id = new.session_id;
  if v_estado is null then
    raise exception 'El turno de caja no existe' using errcode = 'TK002';
  end if;
  if v_estado <> 'open' then
    raise exception 'Ese turno de caja ya se cerró' using errcode = 'TK002';
  end if;

  return new;
end;
$$;

drop trigger if exists expenses_guardas on public.expenses;
create trigger expenses_guardas
  before insert on public.expenses
  for each row execute function public.guarda_gasto();
