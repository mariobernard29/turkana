-- 0042 · La caja del turno, en la base: abrir, resguardo, gasto/ingreso,
--        precorte y corte
--
-- POR QUÉ
-- Es la Fase 3 del plan (docs/separacion-pos-escritorio.md): que el POS deje de
-- necesitar la llave de servicio. La venta ya pasa por `pos_apply_sale` (0037).
-- Lo que la cajera hace con la caja en un día —abrir el turno, mandar efectivo
-- a la caja fuerte, anotar un gasto, hacer un precorte, cortar— hoy son server
-- actions en Vercel que escriben con `service_role`, varias filas una tras
-- otra y sin transacción:
--
--   · El resguardo inserta en `cash_drops` y DESPUÉS en `cash_movements`, sin
--     revisar ninguno de los dos. Si el segundo falla, la caja fuerte dice que
--     llegó dinero que el corte nunca descontó del cajón.
--   · El corte no revisa que el turno siga abierto: cortar dos veces (dos
--     pestañas, o un doble toque con la red lenta) reescribe el primer corte
--     con lo contado la segunda vez, y manda dos correos.
--   · El precorte que cambia de cajera acepta cualquier id, aunque sea de
--     alguien dado de baja.
--
-- Aquí cada operación es una función: una transacción, una ida y vuelta. Las
-- guardas de la 0038 (turno abierto, no sacar más efectivo del que hay,
-- concepto obligatorio) siguen disparando dentro, porque son triggers.
--
-- QUÉ NO ESTÁ AQUÍ, A PROPÓSITO
-- · El correo del corte y el ticket. Salen de la red y no tienen nada que
--   hacer dentro de la transacción. El cliente arma el reporte con lo que ya
--   puede leer (lib/cash-report.ts) y lo manda por la Edge Function `notify`.
-- · Los comprobantes impresos. Son la misma información que entra; los arma el
--   cliente, igual que hoy.
--
-- CON EL JWT DE LA CAJERA
-- Igual que `pos_apply_sale`: `security definer`, primera línea `is_staff()`,
-- el responsable sale de `auth.uid()` y nunca del cuerpo de la llamada.
--
-- SQLSTATE: 'TK000' validación, 'TK002' guarda de caja, '42501' sin permiso.
-- Los mensajes son para la cajera, tal cual.

-- ── Abrir turno ──────────────────────────────────────────────────────────────
-- p: {register_id, opening_float_cents, device_id?, device_name?, platform?}
-- →  {ok, session_id, already_open}
--
-- Un turno por CAJA (0028): si esta caja ya tiene turno abierto —lo haya
-- abierto quien sea— se sigue usando ése, como hoy. Si dos equipos la abren al
-- mismo tiempo, el índice único parcial decide y el que pierde se une al turno
-- del otro.
create or replace function public.pos_open_session(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff  uuid := auth.uid();
  v_reg    uuid := nullif(p->>'register_id', '')::uuid;
  v_dev    uuid := nullif(p->>'device_id', '')::uuid;
  v_fondo  bigint := coalesce((p->>'opening_float_cents')::bigint, 0);
  v_ses    uuid;
  v_ya     boolean := false;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_reg is null then
    raise exception 'Este equipo no tiene caja asignada' using errcode = 'TK000';
  end if;
  if not exists (select 1 from cash_registers where id = v_reg and is_active) then
    raise exception 'Esa caja ya no existe' using errcode = 'TK000';
  end if;
  if v_fondo < 0 then
    raise exception 'El fondo inicial no puede ser negativo' using errcode = 'TK000';
  end if;

  select id into v_ses from cash_sessions where register_id = v_reg and status = 'open';
  if v_ses is not null then
    v_ya := true;
  else
    begin
      insert into cash_sessions (register_id, cashier_id, device_id, opening_float_cents, status)
      values (v_reg, v_staff, v_dev, v_fondo, 'open')
      returning id into v_ses;
    exception when unique_violation then
      select id into v_ses from cash_sessions where register_id = v_reg and status = 'open';
      v_ya := true;
    end;
  end if;

  -- Deja rastro de qué equipo es cuál y de qué caja: sin esto la lista de
  -- equipos del admin son puros UUID sin dueño.
  if v_dev is not null then
    insert into devices (id, name, platform, register_id, last_seen_at)
    values (v_dev, coalesce(nullif(p->>'device_name', ''), 'POS'),
            coalesce(nullif(p->>'platform', ''), 'web'), v_reg, now())
    on conflict (id) do update
      set name = excluded.name, platform = excluded.platform,
          register_id = excluded.register_id, last_seen_at = excluded.last_seen_at;
  end if;

  return jsonb_build_object('ok', true, 'session_id', v_ses, 'already_open', v_ya);
end;
$$;

-- ── Resguardo a caja fuerte ──────────────────────────────────────────────────
-- p: {session_id, amount_cents, notes?}  →  {ok, amount_cents}
create or replace function public.pos_cash_drop(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff  uuid := auth.uid();
  v_ses    uuid := nullif(p->>'session_id', '')::uuid;
  v_monto  bigint := coalesce((p->>'amount_cents')::bigint, 0);
  v_notas  text := nullif(btrim(coalesce(p->>'notes', '')), '');
  v_umbral bigint;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_monto <= 0 then
    raise exception 'Importe inválido' using errcode = 'TK000';
  end if;

  select coalesce(nullif(value, '')::bigint, 0) into v_umbral
    from app_settings where key = 'cash_drop_threshold_cents';

  -- Las dos filas o ninguna. Las guardas de la 0038 (turno abierto, no más
  -- efectivo del que hay) disparan en las dos.
  insert into cash_drops (session_id, amount_cents, responsible_id, threshold_cents, notes)
  values (v_ses, v_monto, v_staff, coalesce(v_umbral, 0), v_notas);

  insert into cash_movements (session_id, type, amount_cents, reference_id, created_by, notes)
  values (v_ses, 'drop', v_monto, null, v_staff, coalesce(v_notas, 'Resguardo a caja fuerte'));

  return jsonb_build_object('ok', true, 'amount_cents', v_monto);
end;
$$;

-- ── Gasto o ingreso de caja ──────────────────────────────────────────────────
-- p: {session_id, kind: 'gasto'|'ingreso', concept, amount_cents}
-- →  {ok, amount_cents, concept}
create or replace function public.pos_cash_entry(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff   uuid := auth.uid();
  v_ses     uuid := nullif(p->>'session_id', '')::uuid;
  v_tipo    text := p->>'kind';
  v_monto   bigint := coalesce((p->>'amount_cents')::bigint, 0);
  v_concepto text := btrim(coalesce(p->>'concept', ''));
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if v_tipo not in ('gasto', 'ingreso') then
    raise exception 'Movimiento de caja desconocido' using errcode = 'TK000';
  end if;
  if v_monto <= 0 then
    raise exception 'Importe inválido' using errcode = 'TK000';
  end if;
  if v_concepto = '' then
    raise exception '%', case v_tipo when 'gasto' then 'Escribe en qué se gastó'
                                     else 'Escribe por qué entró el dinero' end
      using errcode = 'TK000';
  end if;

  insert into cash_movements (session_id, type, method, amount_cents, reference_type, notes, created_by)
  values (v_ses, case v_tipo when 'gasto' then 'expense' else 'in' end, 'cash',
          v_monto, 'manual', v_concepto, v_staff);

  if v_tipo = 'gasto' then
    insert into expenses (session_id, concept, amount_cents, created_by)
    values (v_ses, v_concepto, v_monto, v_staff);
  end if;

  return jsonb_build_object('ok', true, 'amount_cents', v_monto, 'concept', v_concepto);
end;
$$;

-- ── Precorte (corte parcial / cambio de cajera) ──────────────────────────────
-- p: {session_id, cash_cents, debit_cents, credit_cents, amex_cents,
--     transfer_cents, new_cashier_id?}
-- →  {ok}
create or replace function public.pos_precut(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff    uuid := auth.uid();
  v_ses      uuid := nullif(p->>'session_id', '')::uuid;
  v_cash     bigint := coalesce((p->>'cash_cents')::bigint, 0);
  v_debit    bigint := coalesce((p->>'debit_cents')::bigint, 0);
  v_credit   bigint := coalesce((p->>'credit_cents')::bigint, 0);
  v_amex     bigint := coalesce((p->>'amex_cents')::bigint, 0);
  v_transfer bigint := coalesce((p->>'transfer_cents')::bigint, 0);
  v_nueva    uuid := nullif(p->>'new_cashier_id', '')::uuid;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if least(v_cash, v_debit, v_credit, v_amex, v_transfer) < 0 then
    raise exception 'Un precorte no lleva importes negativos' using errcode = 'TK000';
  end if;

  -- Quien recibe el turno tiene que ser personal activo: el turno queda a su
  -- nombre y es quien responde por el corte.
  if v_nueva is not null and not exists (
       select 1 from profiles pr join roles r on r.id = pr.role_id
        where pr.id = v_nueva and pr.is_active and pr.deleted_at is null
          and r.key in ('super_admin','admin','gerente','cajero','inventarios','atencion')) then
    raise exception 'Esa persona no está activa como personal' using errcode = 'TK000';
  end if;

  insert into cash_movements (session_id, type, method, amount_cents, notes, created_by)
  values (v_ses, 'precut', 'cash', v_cash,
          format('Precorte · débito %s · crédito %s · amex %s · transfer %s',
                 to_char(v_debit / 100.0, 'FM999999990.00'),
                 to_char(v_credit / 100.0, 'FM999999990.00'),
                 to_char(v_amex / 100.0, 'FM999999990.00'),
                 to_char(v_transfer / 100.0, 'FM999999990.00')),
          v_staff);

  if v_nueva is not null then
    update cash_sessions set cashier_id = v_nueva where id = v_ses;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- ── Corte ────────────────────────────────────────────────────────────────────
-- p: {session_id, counted_cash_cents, counted_debit_cents, counted_credit_cents,
--     counted_amex_cents, counted_transfer_cents, people_served?}
-- →  {ok, expected_cash, counted_cash, difference}
--
-- El efectivo esperado sale de `cash_en_caja` (0038), que es la traducción
-- literal del bucket de efectivo de `computeCashTotals`. Antes de escribir esto
-- se comparó contra los 130 cortes cerrados que había en producción: los 130
-- dan exactamente el `expected_cash_cents` que guardó el corte de TypeScript.
create or replace function public.pos_close_session(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_staff    uuid := auth.uid();
  v_ses      uuid := nullif(p->>'session_id', '')::uuid;
  v_cash     bigint := coalesce((p->>'counted_cash_cents')::bigint, 0);
  v_debit    bigint := coalesce((p->>'counted_debit_cents')::bigint, 0);
  v_credit   bigint := coalesce((p->>'counted_credit_cents')::bigint, 0);
  v_amex     bigint := coalesce((p->>'counted_amex_cents')::bigint, 0);
  v_transfer bigint := coalesce((p->>'counted_transfer_cents')::bigint, 0);
  v_gente    int    := greatest(0, coalesce((p->>'people_served')::int, 0));
  v_estado   text;
  v_esperado bigint;
  v_dif      bigint;
begin
  if not is_staff() or v_staff is null then
    raise exception 'Sin permisos de personal' using errcode = '42501';
  end if;
  if least(v_cash, v_debit, v_credit, v_amex, v_transfer) < 0 then
    raise exception 'Lo contado no puede ser negativo' using errcode = 'TK000';
  end if;

  -- Candado sobre el turno: si dos equipos cortan a la vez, el segundo espera
  -- y luego ve que ya está cerrado. Mientras, ninguna venta puede colarse (la
  -- guarda de la 0038 lee el estado del turno).
  select status into v_estado from cash_sessions where id = v_ses for update;
  if v_estado is null then
    raise exception 'El turno de caja no existe' using errcode = 'TK002';
  end if;
  if v_estado <> 'open' then
    raise exception 'Este turno ya se cortó' using errcode = 'TK002';
  end if;

  v_esperado := cash_en_caja(v_ses);
  v_dif := v_cash - v_esperado;

  update cash_sessions set
    status                 = 'closed',
    counted_cash_cents     = v_cash,
    counted_debit_cents    = v_debit,
    counted_credit_cents   = v_credit,
    counted_amex_cents     = v_amex,
    counted_card_cents     = v_debit + v_credit + v_amex,  -- total tarjeta (compat históricos)
    counted_transfer_cents = v_transfer,
    expected_cash_cents    = v_esperado,
    difference_cents       = v_dif,
    people_served          = v_gente,
    closed_at              = now(),
    closed_by              = v_staff
  where id = v_ses;

  insert into notifications (type, title, body, data, target_role)
  values ('cash_cut', 'Corte de caja',
          format('Esperado efectivo $%s · contado $%s · diferencia $%s',
                 to_char(v_esperado / 100.0, 'FM999999990.00'),
                 to_char(v_cash / 100.0, 'FM999999990.00'),
                 to_char(v_dif / 100.0, 'FM999999990.00')),
          jsonb_build_object('session_id', v_ses, 'expectedCash', v_esperado,
                             'countedCash', v_cash, 'countedDebit', v_debit,
                             'countedCredit', v_credit, 'countedAmex', v_amex,
                             'countedTransfer', v_transfer, 'difference', v_dif),
          'admin');

  return jsonb_build_object('ok', true, 'expected_cash', v_esperado,
                            'counted_cash', v_cash, 'difference', v_dif);
end;
$$;

revoke all on function public.pos_open_session(jsonb)  from public, anon;
revoke all on function public.pos_cash_drop(jsonb)     from public, anon;
revoke all on function public.pos_cash_entry(jsonb)    from public, anon;
revoke all on function public.pos_precut(jsonb)        from public, anon;
revoke all on function public.pos_close_session(jsonb) from public, anon;
grant execute on function public.pos_open_session(jsonb)  to authenticated, service_role;
grant execute on function public.pos_cash_drop(jsonb)     to authenticated, service_role;
grant execute on function public.pos_cash_entry(jsonb)    to authenticated, service_role;
grant execute on function public.pos_precut(jsonb)        to authenticated, service_role;
grant execute on function public.pos_close_session(jsonb) to authenticated, service_role;
