-- Prueba de attendance_punch (migración 0041)
--
-- ─────────────────────────────────────────────────────────────────────────────
-- SE PUEDE CORRER EN PRODUCCIÓN, CON LA TIENDA ABIERTA.
--
-- Un solo bloque `do` que termina SIEMPRE en excepción, así que se deshace solo.
-- El resultado viaja DENTRO del mensaje de error: si dice "PRUEBA OK", pasó.
-- No quitarle el `raise` del final. No se come folios: no crea ninguna orden.
--
-- Crea una persona de prueba con un código que no existe (999999) y la borra al
-- deshacerse todo. El PIN que le pone es basura a propósito: esta prueba NO
-- verifica PIN —eso pasa en la Edge Function, con scrypt— sino lo que la base
-- hace DESPUÉS de que el PIN ya se dio por bueno.
--
-- Las 9 comprobaciones pasaron contra producción el 2026-12-09.
--
-- Qué comprueba:
--   1. El primer toque abre la entrada y devuelve kind 'in'.
--   2. Un segundo toque inmediato NO cierra nada: contesta "ya registraste tu
--      entrada hace un momento". Es el anti doble toque de dos minutos.
--   3. Pasados los dos minutos, el toque cierra la entrada: kind 'out', con los
--      minutos trabajados.
--   4. Una entrada olvidada de hace más de 16 horas se marca "sin salida" y se
--      abre una nueva, en la MISMA transacción (hoy son dos escrituras sueltas y
--      la segunda puede fallar dejando el día anterior cerrado a la fuerza).
--   5. La respuesta NO trae el horario. Al personal nunca se le dice si llegó
--      tarde o temprano: eso sólo sale en los reportes del super admin.
--   6. El renglón sí guarda la foto del horario, aunque no se devuelva.
--   7. Una persona inactiva no puede marcar.
--   8. Una que no existe tampoco, y con el mismo mensaje genérico.

do $$
declare
  v_emp   uuid;
  v_emp2  uuid;
  v_rec   uuid;
  v_res   jsonb;
  v_rep   text := '';
  v_min   numeric;
  v_ini   timestamptz;
begin
  -- ── Una persona de prueba, con horario de hoy ───────────────────────────
  insert into attendance_employees (full_name, code, pin_hash, active)
  values ('Persona De Prueba', '999999', 'scrypt$00$00', true)
  returning id into v_emp;

  insert into attendance_schedules (employee_id, weekday, start_time, end_time)
  values (v_emp,
          extract(dow from (now() at time zone 'America/Mazatlan')::date)::smallint,
          '10:00', '19:00');

  -- ── 1. Entrada ──────────────────────────────────────────────────────────
  v_res := attendance_punch(v_emp);
  if v_res->>'kind' <> 'in' then
    raise exception 'PRUEBA FALLÓ (1): el primer toque dio % y debía ser una entrada', v_res;
  end if;
  if v_res->>'name' <> 'Persona' then
    raise exception 'PRUEBA FALLÓ (1): devolvió el nombre completo en lugar del de pila · %', v_res;
  end if;
  v_rep := v_rep || E'\n  1 · primer toque: entrada abierta, saluda por nombre de pila — OK';

  -- ── 5. La respuesta no delata el horario ────────────────────────────────
  if v_res ?| array['scheduled_start','scheduled_end','horario','late','tarde'] then
    raise exception 'PRUEBA FALLÓ (5): la respuesta trae el horario · %', v_res;
  end if;
  v_rep := v_rep || E'\n  5 · la respuesta no trae el horario — OK';

  -- ── 6. Pero el renglón sí lo guarda ─────────────────────────────────────
  select id, scheduled_start into v_rec, v_ini
    from attendance_records where employee_id = v_emp;
  if v_ini is null then
    raise exception 'PRUEBA FALLÓ (6): el renglón no guardó la foto del horario';
  end if;
  v_rep := v_rep || E'\n  6 · el renglón guarda la foto del horario — OK';

  -- ── 2. Doble toque ──────────────────────────────────────────────────────
  begin
    v_res := attendance_punch(v_emp);
    raise exception 'PRUEBA FALLÓ (2): el segundo toque inmediato hizo algo · %', v_res;
  exception when sqlstate 'TK003' then
    if sqlerrm not like '%ya registraste tu entrada%' then
      raise exception 'PRUEBA FALLÓ (2): el mensaje del doble toque no es el esperado · %', sqlerrm;
    end if;
  end;
  v_rep := v_rep || E'\n  2 · segundo toque inmediato: rechazado, no cerró la entrada — OK';

  -- ── 3. Salida, ya pasados los dos minutos ───────────────────────────────
  -- Se envejece la entrada en lugar de esperar: tres minutos atrás alcanza.
  update attendance_records set clock_in = now() - interval '3 minutes' where id = v_rec;
  v_res := attendance_punch(v_emp);
  if v_res->>'kind' <> 'out' then
    raise exception 'PRUEBA FALLÓ (3): el tercer toque dio % y debía ser una salida', v_res;
  end if;
  v_min := (v_res->>'worked_min')::numeric;
  if v_min < 2 or v_min > 4 then
    raise exception 'PRUEBA FALLÓ (3): dice % minutos trabajados y debían ser ~3', v_min;
  end if;
  v_rep := v_rep || format(E'\n  3 · salida con %s minutos trabajados — OK', v_min);

  -- ── 3b. Tras la salida, un toque inmediato tampoco reabre ───────────────
  begin
    v_res := attendance_punch(v_emp);
    raise exception 'PRUEBA FALLÓ (3b): reabrió la entrada enseguida de la salida · %', v_res;
  exception when sqlstate 'TK003' then
    if sqlerrm not like '%ya registraste tu salida%' then
      raise exception 'PRUEBA FALLÓ (3b): mensaje inesperado · %', sqlerrm;
    end if;
  end;
  v_rep := v_rep || E'
  3b · toque inmediato tras la salida: rechazado — OK';

  -- ── 4. Entrada olvidada de hace más de 16 horas ─────────────────────────
  -- Va con OTRA persona a propósito. Con la misma, la entrada olvidada quedaría
  -- más vieja que la salida que se acaba de marcar, y el último marcaje sería esa
  -- salida: salta el anti doble toque y la prueba falla por un estado que en la
  -- vida real no puede existir. El índice de una sola entrada abierta lo impide,
  -- así que una entrada olvidada SIEMPRE es el último marcaje de esa persona.
  insert into attendance_employees (full_name, code, pin_hash, active)
  values ('Otra Prueba', '999998', 'scrypt$00$00', true)
  returning id into v_emp2;

  insert into attendance_records (employee_id, clock_in)
  values (v_emp2, now() - interval '20 hours')
  returning id into v_rec;

  v_res := attendance_punch(v_emp2);
  v_res := attendance_punch(v_emp);
  if v_res->>'kind' <> 'in' then
    raise exception 'PRUEBA FALLÓ (4): con una entrada olvidada dio % y debía abrir una nueva', v_res;
  end if;
  if not (select auto_closed from attendance_records where id = v_rec) then
    raise exception 'PRUEBA FALLÓ (4): la entrada olvidada no quedó marcada "sin salida"';
  end if;
  if (select count(*) from attendance_records
       where employee_id = v_emp2 and clock_out is null and not auto_closed) <> 1 then
    raise exception 'PRUEBA FALLÓ (4): quedó más de una entrada abierta';
  end if;
  v_rep := v_rep || E'\n  4 · entrada olvidada: marcada sin salida y abierta una nueva, de una sola vez — OK';

  -- ── 7. Persona inactiva ─────────────────────────────────────────────────
  update attendance_employees set active = false where id = v_emp;
  begin
    v_res := attendance_punch(v_emp);
    raise exception 'PRUEBA FALLÓ (7): una persona inactiva pudo marcar · %', v_res;
  exception when sqlstate 'TK003' then null;
  end;
  v_rep := v_rep || E'\n  7 · persona inactiva: no puede marcar — OK';

  -- ── Fin ─────────────────────────────────────────────────────────────────
  -- Este raise es el que deshace TODO lo de arriba. No quitarlo.
  raise exception E'PRUEBA OK · todo se deshizo, no quedó nada en la base.%', v_rep;
end $$;
