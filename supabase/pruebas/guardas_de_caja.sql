-- Prueba de las guardas de caja (migración 0038)
--
-- ─────────────────────────────────────────────────────────────────────────────
-- SE PUEDE CORRER EN PRODUCCIÓN, CON LA TIENDA ABIERTA.
--
-- Igual que la prueba de la venta: es UN bloque `do` que termina SIEMPRE
-- lanzando una excepción, y una excepción no atrapada deshace la sentencia
-- completa. El turno de prueba y sus movimientos se borran solos. El resultado
-- viaja DENTRO del mensaje de error: si dice "PRUEBA OK", pasó.
--
-- NO envolverla en `begin`/`commit` ni quitarle el `raise` del final "para ver
-- bien el resultado". Si se le quita, deja un turno de prueba abierto, y un
-- turno de prueba abierto en la misma caja le estorba al POS de verdad.
--
-- Esta prueba NO se come folios: no crea ninguna orden.
--
-- Cómo correrla: Supabase → SQL Editor, pegar todo, Run. Va a salir en rojo.
-- Leer el texto rojo.
--
-- Qué comprueba:
--    1. Un importe cero o negativo se rechaza.
--    2. Un precorte en cero SÍ se permite (es una foto del turno, no dinero).
--    3. Nada se puede anotar en un turno ya cerrado.
--    4. Un gasto sin decir en qué se gastó se rechaza; con concepto, pasa.
--    5. Un ingreso manual sin decir por qué entró el dinero se rechaza.
--    6. `cash_en_caja()` cuenta el fondo, suma el efectivo y descuenta lo que
--       salió, y NO cuenta lo que se cobró con tarjeta.
--    7. Un resguardo mayor al efectivo del cajón se rechaza; uno por el total
--       exacto, pasa.
--    8. Un gasto mayor al efectivo del cajón se rechaza.
--    9. Un reembolso en efectivo mayor al efectivo del cajón SÍ pasa. Es la
--       excepción deliberada de la 0038: un retiro se puede posponer, pero una
--       devolución frente a la clienta no.
--   10. La fila de `expenses` no se puede colgar de un turno cerrado.
--   11. Un resguardo en un turno cerrado se rechaza en su propia tabla, antes
--       de que llegue a quedar una fila sin movimiento que la respalde.

do $$
declare
  v_staff   uuid;
  v_reg     uuid;
  v_ses     uuid;
  v_cerrado uuid;
  v_hay     bigint;
  v_rep     text := '';

  -- Importes de la prueba, en centavos.
  c_fondo   bigint := 50000;   -- $500 de fondo inicial
  c_venta   bigint := 30000;   -- $300 cobrados en efectivo
  c_tarjeta bigint := 70000;   -- $700 cobrados con tarjeta (no tocan el cajón)
begin
  -- ── Hacernos pasar por una cajera ───────────────────────────────────────
  -- En el SQL Editor no hay JWT, así que el claim se inyecta a mano.
  -- `set local` muere con la transacción.
  select p.id into v_staff
    from profiles p join roles r on r.id = p.role_id
   where r.key in ('cajero','admin','gerente') limit 1;
  if v_staff is null then
    raise exception 'PRUEBA NO CORRIÓ: no hay ningún perfil de personal';
  end if;
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_staff, 'user_role', 'cajero')::text, true);

  -- ── Un turno propio, para no tocar el de la tienda ──────────────────────
  -- Se usa una caja cualquiera: el índice único de la 0028 es por caja y
  -- estado, así que si esa caja ya tiene turno abierto, hay que tomar otra.
  select r.id into v_reg
    from cash_registers r
   where not exists (
     select 1 from cash_sessions s where s.register_id = r.id and s.status = 'open')
   limit 1;
  if v_reg is null then
    raise exception 'PRUEBA NO CORRIÓ: todas las cajas tienen turno abierto. '
      'Correrla cuando al menos una esté cerrada, o registrar una caja de prueba.';
  end if;

  insert into cash_sessions (register_id, cashier_id, opening_float_cents, status)
  values (v_reg, v_staff, c_fondo, 'open') returning id into v_ses;

  insert into cash_sessions (register_id, cashier_id, opening_float_cents, status, closed_at)
  values (v_reg, v_staff, 0, 'closed', now()) returning id into v_cerrado;

  v_rep := format('turno de prueba %s · fondo %s centavos', left(v_ses::text, 8), c_fondo);

  -- ── 1. Importe cero o negativo ──────────────────────────────────────────
  begin
    insert into cash_movements (session_id, type, method, amount_cents, created_by)
    values (v_ses, 'sale', 'cash', 0, v_staff);
    raise exception 'PRUEBA FALLÓ (1): se aceptó una venta de cero';
  exception when check_violation then null;
  end;
  begin
    insert into cash_movements (session_id, type, method, amount_cents, created_by)
    values (v_ses, 'sale', 'cash', -100, v_staff);
    raise exception 'PRUEBA FALLÓ (1): se aceptó una venta negativa';
  exception when check_violation then null;
  end;
  v_rep := v_rep || E'\n   1 · importe cero o negativo: rechazado — OK';

  -- ── 2. El precorte en cero sí se permite ────────────────────────────────
  insert into cash_movements (session_id, type, method, amount_cents, created_by)
  values (v_ses, 'precut', 'cash', 0, v_staff);
  v_rep := v_rep || E'\n   2 · precorte en cero: aceptado — OK';

  -- ── 3. Turno cerrado ────────────────────────────────────────────────────
  begin
    insert into cash_movements (session_id, type, method, amount_cents, created_by)
    values (v_cerrado, 'sale', 'cash', c_venta, v_staff);
    raise exception 'PRUEBA FALLÓ (3): se anotó una venta en un turno cerrado';
  exception when sqlstate 'TK002' then null;
  end;
  v_rep := v_rep || E'\n   3 · venta en turno cerrado: rechazada — OK';

  -- ── 4. Gasto sin concepto ───────────────────────────────────────────────
  begin
    insert into cash_movements (session_id, type, method, amount_cents, created_by)
    values (v_ses, 'expense', 'cash', 1000, v_staff);
    raise exception 'PRUEBA FALLÓ (4): se aceptó un gasto sin concepto';
  exception when sqlstate 'TK002' then null;
  end;
  begin
    insert into cash_movements (session_id, type, method, amount_cents, notes, created_by)
    values (v_ses, 'expense', 'cash', 1000, '   ', v_staff);
    raise exception 'PRUEBA FALLÓ (4): se aceptó un gasto cuyo concepto son espacios';
  exception when sqlstate 'TK002' then null;
  end;
  v_rep := v_rep || E'\n   4 · gasto sin concepto: rechazado — OK';

  -- ── 5. Ingreso manual sin motivo ────────────────────────────────────────
  begin
    insert into cash_movements (session_id, type, method, amount_cents, reference_type, created_by)
    values (v_ses, 'in', 'cash', 1000, 'manual', v_staff);
    raise exception 'PRUEBA FALLÓ (5): se aceptó un ingreso manual sin motivo';
  exception when sqlstate 'TK002' then null;
  end;
  -- Un abono de apartado sí entra sin nota: su referencia dice de dónde viene.
  insert into cash_movements (session_id, type, method, amount_cents, reference_type, created_by)
  values (v_ses, 'in', 'cash', 1, 'layaway', v_staff);
  v_rep := v_rep || E'\n   5 · ingreso manual sin motivo: rechazado, y el abono de apartado sí pasa — OK';

  -- ── 6. La cuenta del cajón ──────────────────────────────────────────────
  insert into cash_movements (session_id, type, method, amount_cents, created_by)
  values (v_ses, 'sale', 'cash', c_venta, v_staff);
  insert into cash_movements (session_id, type, method, amount_cents, created_by)
  values (v_ses, 'sale', 'debit', c_tarjeta, v_staff);

  v_hay := cash_en_caja(v_ses);
  -- fondo + venta en efectivo + el peso del abono de apartado. La tarjeta no.
  if v_hay <> c_fondo + c_venta + 1 then
    raise exception 'PRUEBA FALLÓ (6): el cajón dice % y debería decir %',
      v_hay, c_fondo + c_venta + 1;
  end if;
  v_rep := v_rep || format(E'\n   6 · cajón = fondo + efectivo, sin la tarjeta: %s centavos — OK', v_hay);

  -- ── 7. Resguardo mayor al efectivo ──────────────────────────────────────
  begin
    insert into cash_drops (session_id, amount_cents, responsible_id)
    values (v_ses, v_hay + 1, v_staff);
    raise exception 'PRUEBA FALLÓ (7): se resguardó más efectivo del que hay';
  exception when sqlstate 'TK002' then null;
  end;
  -- Por el total exacto sí se puede: dejar el cajón en cero es legítimo.
  insert into cash_drops (session_id, amount_cents, responsible_id)
  values (v_ses, v_hay, v_staff);
  insert into cash_movements (session_id, type, amount_cents, notes, created_by)
  values (v_ses, 'drop', v_hay, 'Resguardo de prueba', v_staff);
  if cash_en_caja(v_ses) <> 0 then
    raise exception 'PRUEBA FALLÓ (7): tras resguardar todo, el cajón dice %',
      cash_en_caja(v_ses);
  end if;
  v_rep := v_rep || E'\n   7 · resguardo mayor al efectivo: rechazado; por el total exacto: aceptado — OK';

  -- ── 8. Gasto mayor al efectivo (el cajón quedó en cero) ─────────────────
  begin
    insert into cash_movements (session_id, type, method, amount_cents, notes, created_by)
    values (v_ses, 'expense', 'cash', 100, 'Pilas para la báscula', v_staff);
    raise exception 'PRUEBA FALLÓ (8): se gastó efectivo que no estaba en el cajón';
  exception when sqlstate 'TK002' then null;
  end;
  v_rep := v_rep || E'\n   8 · gasto mayor al efectivo: rechazado — OK';

  -- ── 9. El reembolso en efectivo no se guarda (a propósito) ──────────────
  insert into cash_movements (session_id, type, method, amount_cents, notes, created_by)
  values (v_ses, 'refund', 'cash', 20000, 'Devolución de prueba', v_staff);
  if cash_en_caja(v_ses) <> -20000 then
    raise exception 'PRUEBA FALLÓ (9): tras el reembolso el cajón dice %, se esperaba -20000',
      cash_en_caja(v_ses);
  end if;
  v_rep := v_rep || E'\n   9 · reembolso en efectivo sin fondos: aceptado a propósito, deja el cajón en negativo — OK';

  -- ── 10. La fila del gasto, colgada de un turno cerrado ──────────────────
  begin
    insert into expenses (session_id, concept, amount_cents, created_by)
    values (v_cerrado, 'Gasto de prueba', 1000, v_staff);
    raise exception 'PRUEBA FALLÓ (10): se colgó un gasto de un turno cerrado';
  exception when sqlstate 'TK002' then null;
  end;
  begin
    insert into expenses (session_id, concept, amount_cents, created_by)
    values (v_ses, '  ', 1000, v_staff);
    raise exception 'PRUEBA FALLÓ (10): se aceptó un gasto sin concepto';
  exception when check_violation then null;
  end;
  v_rep := v_rep || E'\n  10 · gasto en turno cerrado y gasto sin concepto: rechazados — OK';

  -- ── 11. Resguardo en turno cerrado ──────────────────────────────────────
  begin
    insert into cash_drops (session_id, amount_cents, responsible_id)
    values (v_cerrado, 100, v_staff);
    raise exception 'PRUEBA FALLÓ (11): se resguardó en un turno cerrado';
  exception when sqlstate 'TK002' then null;
  end;
  v_rep := v_rep || E'\n  11 · resguardo en turno cerrado: rechazado — OK';

  -- ── Fin ─────────────────────────────────────────────────────────────────
  -- Este raise es el que deshace TODO lo de arriba. No quitarlo.
  raise exception E'PRUEBA OK · todo se deshizo, no quedó nada en la base.\n  %', v_rep;
end $$;
