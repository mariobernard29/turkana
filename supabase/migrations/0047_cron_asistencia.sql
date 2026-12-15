-- ============================================================================
-- 0047 · El reporte semanal de asistencia corre en Supabase (pg_cron)
-- ============================================================================
-- Hoy lo dispara el cron de Vercel (/api/cron/asistencia, 14:00 UTC). Aquí se
-- programa la Edge Function `attendance-cron` para las 14:30 UTC, todos los días:
-- la función sólo manda algo el día en que empieza la semana laboral, y guarda
-- la semana enviada, así que mientras corran las dos no se repite el correo (la
-- segunda ve "ya se envió esta semana"). Después de una semana comparando, se
-- quita el cron de Vercel (F7).
--
-- La llamada lleva un secreto aleatorio que vive en Vault: se crea aquí, dentro
-- de la base, y nunca sale de ella. La función lo comprueba con
-- cron_secret_ok(), que sólo puede llamar service_role.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'attendance_cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'attendance_cron_secret',
      'Lo manda pg_cron a la Edge Function attendance-cron (0047).'
    );
  end if;
end $$;

create or replace function public.cron_secret_ok(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(p_secret, '') <> ''
     and exists (select 1 from vault.decrypted_secrets
                  where name = 'attendance_cron_secret' and decrypted_secret = p_secret);
$$;

revoke all on function public.cron_secret_ok(text) from public, anon, authenticated;
grant execute on function public.cron_secret_ok(text) to service_role;

-- Reprogramar es idempotente: si ya existe, se reemplaza.
select cron.unschedule(jobid) from cron.job where jobname = 'asistencia-semanal';

select cron.schedule(
  'asistencia-semanal',
  '30 14 * * *',
  $job$
    select net.http_post(
      url     := 'https://dfdmevftljdeqheduewc.supabase.co/functions/v1/attendance-cron',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'attendance_cron_secret')
      ),
      body    := '{}'::jsonb,
      timeout_milliseconds := 60000
    );
  $job$
);
