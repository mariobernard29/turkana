-- Prueba de pos_apply_sale (0037): Rewards, fiado y descuento
--
-- ─────────────────────────────────────────────────────────────────────────────
-- SE PUEDE CORRER EN PRODUCCIÓN, CON LA TIENDA ABIERTA.
--
-- Mismo patrón que pos_apply_sale.sql: UN bloque `do` que termina SIEMPRE en
-- excepción, así que todo se deshace solo. El resultado viaja dentro del
-- mensaje: si dice "PRUEBA OK", pasó. No quitarle el `raise` del final, ni
-- envolverla en begin/commit.
--
-- Lo único que no se deshace es el folio: cada venta que sale bien se come un
-- número de `order_folio_seq` (las secuencias no entran en el rollback). Esta
-- prueba se come seis. Es la numeración interna de órdenes, no un folio fiscal.
--
-- POR QUÉ EXISTE
-- La prueba de pos_apply_sale.sql dejó fuera, a propósito, lo que mueve dinero
-- que no es del cajón: "rewards, fiado, descuentos autorizados — hay que
-- probarlo a mano con la interfaz". Antes de que la venta real de la tienda
-- pase por la función, eso no puede quedarse en "a mano": son justo los caminos
-- donde un error no se ve en el corte del día sino semanas después, en el saldo
-- de una clienta.
--
-- Usa SERVICIOS en lugar de piezas: así los importes son exactos y la prueba no
-- depende de que haya existencias de nada.
--
-- Qué comprueba:
--   R1. Pago mixto Rewards + efectivo: baja el saldo, queda el renglón de canje
--       ligado a la orden, la orden guarda lo canjeado, y a la caja SÓLO entra
--       el efectivo (Rewards no es dinero del cajón).
--   R2. Rewards sin cliente: rechazado.
--   R3. Rewards con saldo insuficiente: rechazado y el saldo no se mueve.
--   R4. Rewards por encima del tope por compra: rechazado aunque haya saldo.
--   C1. Fiado a una clienta sin cuenta: se le abre una con el límite por
--       omisión, sube el saldo, queda el cargo ligado a la orden, y la caja lo
--       anota como 'credit' (el corte lo reporta como fiado del turno).
--   C2. Fiado que excede el límite, sin autorización: rechazado, el saldo no se
--       mueve y no queda ninguna orden.
--   C3. El mismo fiado CON autorización: pasa, y queda en la bitácora quién lo
--       autorizó.
--   C4. Cuenta suspendida: rechazado.
--   C5. Fiado sin cliente: rechazado.
--   D1. Descuento autorizado: el total baja, la orden dice quién autorizó, y la
--       bitácora lo registra.
--   D2. Un descuento mayor que la mercancía se topa en la mercancía.
--   P1. Pagos que no suman el total: rechazado.

do $$
declare
  v_staff    uuid;
  v_reg      uuid;
  v_ses      uuid;
  v_cli      uuid;
  v_cli2     uuid;
  v_res      jsonb;
  v_order    uuid;
  v_cuenta   uuid;
  v_tope     bigint;
  v_lim_def  bigint;
  v_n        bigint;
  v_rep      text := '';

  -- Una venta de un solo servicio, con los pagos que se le pasen.
  c_srv      constant text := 'ZZZ prueba de cuentas';
begin
  -- ── Hacernos pasar por una cajera ───────────────────────────────────────
  select p.id into v_staff
    from profiles p join roles r on r.id = p.role_id
   where r.key in ('cajero','admin','gerente') limit 1;
  if v_staff is null then
    raise exception 'PRUEBA NO CORRIÓ: no hay ningún perfil de personal';
  end if;
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', v_staff, 'user_role', 'cajero')::text, true);

  -- ── Un turno de caja ────────────────────────────────────────────────────
  select id into v_ses from cash_sessions where status = 'open' limit 1;
  if v_ses is null then
    select id into v_reg from cash_registers limit 1;
    insert into cash_sessions (register_id, cashier_id, opening_float_cents, status)
    values (v_reg, v_staff, 0, 'open') returning id into v_ses;
  end if;

  -- ── Dos clientas de prueba ──────────────────────────────────────────────
  insert into customers (full_name) values ('ZZZ PRUEBA Cuentas Uno') returning id into v_cli;
  insert into customers (full_name) values ('ZZZ PRUEBA Cuentas Dos') returning id into v_cli2;
  insert into customer_rewards (customer_id, balance_cents) values (v_cli, 50000);

  select coalesce((select value::bigint from app_settings where key = 'rewards_max_redeem_cents'), 100000)
    into v_tope;
  select coalesce((select value::bigint from app_settings where key = 'credit_default_limit_cents'), 500000)
    into v_lim_def;

  -- ════ REWARDS ═══════════════════════════════════════════════════════════

  -- R1. $300 = $200 en Rewards + $100 en efectivo
  v_res := pos_apply_sale(jsonb_build_object(
    'session_id', v_ses, 'customer_id', v_cli,
    'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 30000)),
    'payments', jsonb_build_array(
      jsonb_build_object('method', 'rewards', 'amount_cents', 20000),
      jsonb_build_object('method', 'cash',    'amount_cents', 10000))));
  select id into v_order from orders where order_number = v_res#>>'{ticket,orderNumber}';

  if (select balance_cents from customer_rewards where customer_id = v_cli) <> 30000 then
    raise exception 'PRUEBA FALLÓ (R1): el saldo de Rewards debía quedar en 30000 y quedó en %',
      (select balance_cents from customer_rewards where customer_id = v_cli);
  end if;
  if not exists (select 1 from reward_transactions
                  where customer_id = v_cli and order_id = v_order
                    and type = 'redeem' and amount_cents = -20000) then
    raise exception 'PRUEBA FALLÓ (R1): no quedó el renglón de canje ligado a la orden';
  end if;
  if (select rewards_redeemed_cents from orders where id = v_order) <> 20000 then
    raise exception 'PRUEBA FALLÓ (R1): la orden no guardó lo canjeado';
  end if;
  if (select count(*) from cash_movements where reference_id = v_order) <> 1
     or (select method from cash_movements where reference_id = v_order) <> 'cash'
     or (select amount_cents from cash_movements where reference_id = v_order) <> 10000 then
    raise exception 'PRUEBA FALLÓ (R1): a la caja debía entrar sólo el efectivo, 10000';
  end if;
  v_rep := v_rep || E'\n  R1 · Rewards + efectivo: saldo 50000→30000, canje ligado, a la caja sólo el efectivo — OK';

  -- R2. Rewards sin cliente
  begin
    perform pos_apply_sale(jsonb_build_object(
      'session_id', v_ses,
      'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 1000)),
      'payments', jsonb_build_array(jsonb_build_object('method', 'rewards', 'amount_cents', 1000))));
    raise exception 'PRUEBA FALLÓ (R2): se aceptó Rewards sin cliente';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  R2 · Rewards sin cliente: «%s» — OK', sqlerrm);
  end;

  -- R3. Saldo insuficiente (le quedan 30000; pide 40000)
  begin
    perform pos_apply_sale(jsonb_build_object(
      'session_id', v_ses, 'customer_id', v_cli,
      'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 40000)),
      'payments', jsonb_build_array(jsonb_build_object('method', 'rewards', 'amount_cents', 40000))));
    raise exception 'PRUEBA FALLÓ (R3): se aceptó un canje mayor que el saldo';
  exception when sqlstate 'TK000' then
    if (select balance_cents from customer_rewards where customer_id = v_cli) <> 30000 then
      raise exception 'PRUEBA FALLÓ (R3): el rechazo movió el saldo';
    end if;
    v_rep := v_rep || format(E'\n  R3 · saldo insuficiente: «%s», el saldo no se movió — OK', sqlerrm);
  end;

  -- R4. Por encima del tope, con saldo de sobra
  update customer_rewards set balance_cents = v_tope + 100000 where customer_id = v_cli;
  begin
    perform pos_apply_sale(jsonb_build_object(
      'session_id', v_ses, 'customer_id', v_cli,
      'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', v_tope + 100)),
      'payments', jsonb_build_array(jsonb_build_object('method', 'rewards', 'amount_cents', v_tope + 100))));
    raise exception 'PRUEBA FALLÓ (R4): se aceptó un canje por encima del tope de %', v_tope;
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  R4 · por encima del tope (%s): «%s» — OK', v_tope, sqlerrm);
  end;

  -- ════ FIADO ═════════════════════════════════════════════════════════════

  -- C1. Clienta sin cuenta: fiado de $150
  v_res := pos_apply_sale(jsonb_build_object(
    'session_id', v_ses, 'customer_id', v_cli2,
    'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 15000)),
    'payments', jsonb_build_array(jsonb_build_object('method', 'credit', 'amount_cents', 15000)),
    'credit', jsonb_build_object('due_date', (current_date + 30)::text, 'notes', 'prueba')));
  select id into v_order from orders where order_number = v_res#>>'{ticket,orderNumber}';
  select id into v_cuenta from credit_accounts where customer_id = v_cli2;

  if v_cuenta is null then
    raise exception 'PRUEBA FALLÓ (C1): no se le abrió cuenta de crédito';
  end if;
  if (select limit_cents from credit_accounts where id = v_cuenta) <> v_lim_def then
    raise exception 'PRUEBA FALLÓ (C1): la cuenta no tomó el límite por omisión %', v_lim_def;
  end if;
  if (select balance_cents from credit_accounts where id = v_cuenta) <> 15000 then
    raise exception 'PRUEBA FALLÓ (C1): el saldo debía quedar en 15000';
  end if;
  if not exists (select 1 from credit_transactions
                  where account_id = v_cuenta and order_id = v_order and type = 'charge'
                    and amount_cents = 15000 and due_date = current_date + 30
                    and cash_session_id = v_ses) then
    raise exception 'PRUEBA FALLÓ (C1): no quedó el cargo ligado a la orden, con su vencimiento y su turno';
  end if;
  if not exists (select 1 from cash_movements
                  where reference_id = v_order and method = 'credit' and amount_cents = 15000) then
    raise exception 'PRUEBA FALLÓ (C1): la caja no anotó el fiado del turno';
  end if;
  v_rep := v_rep || format(E'\n  C1 · fiado sin cuenta: cuenta abierta con límite %s, saldo 15000, cargo ligado, fiado del turno anotado — OK', v_lim_def);

  -- C2. Excede el límite, sin autorización: límite 20000, saldo 15000, pide 10000
  update credit_accounts set limit_cents = 20000 where id = v_cuenta;
  select count(*) into v_n from orders where customer_id = v_cli2;
  begin
    perform pos_apply_sale(jsonb_build_object(
      'session_id', v_ses, 'customer_id', v_cli2,
      'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 10000)),
      'payments', jsonb_build_array(jsonb_build_object('method', 'credit', 'amount_cents', 10000))));
    raise exception 'PRUEBA FALLÓ (C2): se aceptó un fiado por encima del límite sin autorización';
  exception when sqlstate 'TK000' then
    if (select balance_cents from credit_accounts where id = v_cuenta) <> 15000 then
      raise exception 'PRUEBA FALLÓ (C2): el rechazo movió el saldo';
    end if;
    if (select count(*) from orders where customer_id = v_cli2) <> v_n then
      raise exception 'PRUEBA FALLÓ (C2): el rechazo dejó una orden';
    end if;
    v_rep := v_rep || format(E'\n  C2 · excede el límite sin autorizar: «%s», sin orden y sin mover el saldo — OK', sqlerrm);
  end;

  -- C3. El mismo fiado, autorizado
  v_res := pos_apply_sale(jsonb_build_object(
    'session_id', v_ses, 'customer_id', v_cli2,
    'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 10000)),
    'payments', jsonb_build_array(jsonb_build_object('method', 'credit', 'amount_cents', 10000)),
    'credit', jsonb_build_object('authorized_by', 'Gerente de prueba')));
  select id into v_order from orders where order_number = v_res#>>'{ticket,orderNumber}';
  if (select balance_cents from credit_accounts where id = v_cuenta) <> 25000 then
    raise exception 'PRUEBA FALLÓ (C3): el saldo debía quedar en 25000';
  end if;
  if not exists (select 1 from audit_logs
                  where action = 'credit.limit_override' and entity_id = v_cuenta
                    and after->>'authorized_by' = 'Gerente de prueba'
                    and (after->>'order_id')::uuid = v_order) then
    raise exception 'PRUEBA FALLÓ (C3): la bitácora no dice quién autorizó';
  end if;
  v_rep := v_rep || E'\n  C3 · el mismo fiado autorizado: pasa, saldo 25000 sobre límite 20000, bitácora con quien autorizó — OK';

  -- C4. Cuenta suspendida
  update credit_accounts set status = 'suspended' where id = v_cuenta;
  begin
    perform pos_apply_sale(jsonb_build_object(
      'session_id', v_ses, 'customer_id', v_cli2,
      'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 1000)),
      'payments', jsonb_build_array(jsonb_build_object('method', 'credit', 'amount_cents', 1000)),
      'credit', jsonb_build_object('authorized_by', 'Ni con autorización')));
    raise exception 'PRUEBA FALLÓ (C4): se fió a una cuenta suspendida';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  C4 · cuenta suspendida, aun con autorización: «%s» — OK', sqlerrm);
  end;

  -- C5. Fiado sin cliente
  begin
    perform pos_apply_sale(jsonb_build_object(
      'session_id', v_ses,
      'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 1000)),
      'payments', jsonb_build_array(jsonb_build_object('method', 'credit', 'amount_cents', 1000))));
    raise exception 'PRUEBA FALLÓ (C5): se fió sin cliente';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  C5 · fiado sin cliente: «%s» — OK', sqlerrm);
  end;

  -- ════ DESCUENTO ═════════════════════════════════════════════════════════

  -- D1. $100 con $25 de descuento
  v_res := pos_apply_sale(jsonb_build_object(
    'session_id', v_ses,
    'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 10000)),
    'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', 7500)),
    'discount', jsonb_build_object('cents', 2500, 'authorized_by', 'Dueña de prueba',
                                   'concept', 'Clienta frecuente')));
  select id into v_order from orders where order_number = v_res#>>'{ticket,orderNumber}';
  if (select discount_cents from orders where id = v_order) <> 2500
     or (select total_cents from orders where id = v_order) <> 7500
     or (v_res#>>'{ticket,discountCents}')::bigint <> 2500 then
    raise exception 'PRUEBA FALLÓ (D1): el descuento no quedó en la orden o en el ticket · %', v_res;
  end if;
  if (select notes from orders where id = v_order) not like '%autorizó Dueña de prueba%' then
    raise exception 'PRUEBA FALLÓ (D1): la orden no dice quién autorizó · %',
      (select notes from orders where id = v_order);
  end if;
  if not exists (select 1 from audit_logs
                  where action = 'order.discount' and entity_id = v_order
                    and (after->>'discount_cents')::bigint = 2500
                    and after->>'authorized_by' = 'Dueña de prueba') then
    raise exception 'PRUEBA FALLÓ (D1): la bitácora no registró el descuento';
  end if;
  v_rep := v_rep || E'\n  D1 · descuento de 2500 sobre 10000: total 7500, la orden y la bitácora dicen quién autorizó — OK';

  -- D2. Descuento mayor que la mercancía: se topa
  v_res := pos_apply_sale(jsonb_build_object(
    'session_id', v_ses,
    'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 10000)),
    'payments', '[]'::jsonb,
    'discount', jsonb_build_object('cents', 99999, 'authorized_by', 'Dueña de prueba')));
  if (v_res#>>'{ticket,discountCents}')::bigint <> 10000 or (v_res#>>'{ticket,total}')::bigint <> 0 then
    raise exception 'PRUEBA FALLÓ (D2): el descuento no se topó en la mercancía · %', v_res;
  end if;
  v_rep := v_rep || E'\n  D2 · descuento de 99999 sobre 10000: se topa en 10000, total 0 — OK';

  -- ════ PAGOS ═════════════════════════════════════════════════════════════

  -- P1. Pagos que no suman el total
  begin
    perform pos_apply_sale(jsonb_build_object(
      'session_id', v_ses,
      'services', jsonb_build_array(jsonb_build_object('concept', c_srv, 'amount_cents', 10000)),
      'payments', jsonb_build_array(jsonb_build_object('method', 'cash', 'amount_cents', 9999))));
    raise exception 'PRUEBA FALLÓ (P1): se aceptó un pago que no cuadra';
  exception when sqlstate 'TK000' then
    v_rep := v_rep || format(E'\n  P1 · pagos que no suman el total: «%s» — OK', sqlerrm);
  end;

  -- Este raise es el que deshace TODO lo de arriba. No quitarlo.
  raise exception E'PRUEBA OK · todo se deshizo, no quedó nada en la base.%', v_rep;
end $$;
