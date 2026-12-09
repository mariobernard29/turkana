-- 0041 · El marcaje del checador, en la base
--
-- POR QUÉ
-- Hoy `punch()` (app/pos/attendance-actions.ts) hace seis consultas sueltas:
-- busca a la persona, revisa el bloqueo, verifica el PIN, busca la entrada
-- abierta, busca el último marcaje, y según eso cierra la entrada o abre otra.
-- Entre una y otra no hay transacción, así que dos toques simultáneos pueden
-- cruzarse, y una entrada olvidada se marca `auto_closed` aunque la inserción
-- que venía después falle: queda el día anterior cerrado a la fuerza y sin
-- entrada nueva.
--
-- De todo eso, lo ÚNICO que no puede vivir en Postgres es la verificación del
-- PIN: el hash es scrypt y pgcrypto no lo trae. Esa parte se queda en la Edge
-- Function `attendance`, que es obligatoria de todos modos porque
-- `attendance_*` tiene RLS activa SIN políticas a propósito (ver 0032) y el
-- hash del PIN no debe salir de ahí.
--
-- Lo demás se mueve aquí y se vuelve atómico. De paso deja de haber dos
-- implementaciones del huso horario de la tienda: el `businessDayKey` y el
-- `storeWallTime` de lib/dates.ts se vuelven una fecha y una hora de pared en
-- 'America/Mazatlan', que es lo que Postgres sabe hacer de nacimiento. Si esto
-- viviera en Deno habría que copiar esas funciones y mantenerlas iguales en dos
-- lenguajes, que es justo la divergencia que el plan quiere evitar.
--
-- REGLA DEL NEGOCIO QUE NO SE TOCA
-- Al personal NUNCA se le dice si llegó tarde o temprano; eso sólo sale en los
-- reportes del super admin. Por eso la respuesta no lleva el horario ni nada que
-- permita deducirlo: la foto del horario se guarda en el renglón, y no se
-- devuelve.
--
-- SQLSTATE 'TK003' → el mensaje es para la persona que está en el checador.

-- ── El horario de una persona para un día de la tienda ───────────────────────
-- Traducción de scheduleForDay() (lib/attendance.ts): null = descanso, y un
-- turno que cruza la medianoche termina al día siguiente.
-- `extract(dow)` da 0 = domingo, igual que dayKeyWeekday().
create or replace function public.attendance_horario(p_employee uuid, p_dia date)
returns table (inicio timestamptz, fin timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select (p_dia + s.start_time) at time zone 'America/Mazatlan',
         case
           when s.end_time > s.start_time
             then (p_dia + s.end_time) at time zone 'America/Mazatlan'
           else (p_dia + 1 + s.end_time) at time zone 'America/Mazatlan'
         end
    from attendance_schedules s
   where s.employee_id = p_employee
     and s.weekday = extract(dow from p_dia)::smallint;
$$;

-- ── El marcaje ───────────────────────────────────────────────────────────────
-- Entra con la persona YA identificada: el PIN se verificó afuera.
create or replace function public.attendance_punch(
  p_employee uuid,
  p_register uuid default null,
  p_device   text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- 16 horas: una entrada más vieja que eso es una salida que nadie marcó.
  c_max_horas constant numeric := 16;
  -- Dos toques seguidos no deben cerrar la entrada que se acaba de abrir.
  c_doble_toque constant interval := interval '2 minutes';

  v_ahora     timestamptz := now();
  v_dia       date;
  v_nombre    text;
  v_primero   text;
  v_open_id   uuid;
  v_open_in   timestamptz;
  v_ult_in    timestamptz;
  v_ult_out   timestamptz;
  v_ult       timestamptz;
  v_ini       timestamptz;
  v_fin       timestamptz;
begin
  v_dia := (v_ahora at time zone 'America/Mazatlan')::date;

  -- El candado es por persona: dos toques simultáneos se forman en lugar de
  -- cruzarse. Es lo que hoy no existe, porque son consultas sueltas.
  select full_name into v_nombre
    from attendance_employees
   where id = p_employee and active
     for update;
  -- `found`, no `v_nombre is null`: lo que decide es si hubo renglón, no si el
  -- nombre viene vacío.
  if not found then
    raise exception 'Código o PIN incorrecto' using errcode = 'TK003';
  end if;
  v_primero := split_part(v_nombre, ' ', 1);

  select id, clock_in into v_open_id, v_open_in
    from attendance_records
   where employee_id = p_employee
     and clock_out is null
     and not auto_closed
   limit 1;

  select clock_in, clock_out into v_ult_in, v_ult_out
    from attendance_records
   where employee_id = p_employee
   order by clock_in desc
   limit 1;

  v_ult := coalesce(v_ult_out, v_ult_in);
  if v_ult is not null and v_ahora - v_ult < c_doble_toque then
    raise exception '%, ya registraste tu % hace un momento.',
      v_primero, case when v_ult_out is not null then 'salida' else 'entrada' end
      using errcode = 'TK003';
  end if;

  -- ── Salida ────────────────────────────────────────────────────────────────
  if v_open_id is not null
     and extract(epoch from (v_ahora - v_open_in)) / 3600 <= c_max_horas then
    update attendance_records set clock_out = v_ahora where id = v_open_id;
    return jsonb_build_object(
      'ok', true, 'kind', 'out', 'name', v_primero, 'at', v_ahora,
      'worked_min', round(extract(epoch from (v_ahora - v_open_in)) / 60)
    );
  end if;

  -- Entrada olvidada de otro día: se marca "sin salida" y se abre una nueva.
  -- Aquí las dos cosas pasan juntas o no pasan: si la entrada nueva no se puede
  -- abrir, la vieja no se queda cerrada a la fuerza.
  if v_open_id is not null then
    update attendance_records set auto_closed = true where id = v_open_id;
  end if;

  -- ── Entrada ───────────────────────────────────────────────────────────────
  select h.inicio, h.fin into v_ini, v_fin
    from attendance_horario(p_employee, v_dia) h;

  begin
    insert into attendance_records
      (employee_id, clock_in, scheduled_start, scheduled_end, register_id, device_id)
    values (p_employee, v_ahora, v_ini, v_fin, p_register, p_device);
  exception
    when foreign_key_violation then
      -- La caja que venía en la cookie ya no existe. La caja es un dato de
      -- referencia: no vale la pena perder el marcaje por eso.
      insert into attendance_records
        (employee_id, clock_in, scheduled_start, scheduled_end, register_id, device_id)
      values (p_employee, v_ahora, v_ini, v_fin, null, p_device);
    when unique_violation then
      -- El índice parcial attendance_records_one_open: otro toque simultáneo ya
      -- abrió la entrada.
      raise exception '%, ya registraste tu entrada hace un momento.', v_primero
        using errcode = 'TK003';
  end;

  return jsonb_build_object(
    'ok', true, 'kind', 'in', 'name', v_primero, 'at', v_ahora
  );
end;
$$;

-- Sólo la Edge Function (service_role) marca. Un cliente con la llave anónima o
-- con sesión de clienta no tiene nada que hacer aquí, y `authenticated` no
-- significa personal: cada clienta de Rewards también lo es.
revoke all on function public.attendance_horario(uuid, date) from public, anon, authenticated;
revoke all on function public.attendance_punch(uuid, uuid, text) from public, anon, authenticated;
