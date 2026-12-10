# Edge Functions — Turkana

Estas funciones existen por **una sola razón**: guardar lo que no puede bajar a
la PC del mostrador.

Cuando el punto de venta pase a ser una aplicación de escritorio, la cajera va a
hablar directo con PostgREST usando su propio JWT, y la RLS la va a frenar donde
tenga que frenarla. Eso cubre casi todo: catálogo, caja, clientes, inventario.
Lo que **no** se puede hacer así es lo que exige privilegio o un secreto:

| Función | Qué guarda | Auth |
|---|---|---|
| `attendance` | El hash del PIN. `attendance_*` tiene RLS activa **sin políticas** a propósito (ver migración 0032): nadie entra ahí con el JWT de una cajera. | JWT + personal |
| `staff-auth` | La traducción de número de empleado a cuenta, que exige leer `auth.users`. | **ninguna** (es el login) |
| `staff-admin` | Altas, bajas, roles y permisos del personal (`auth.admin`). La lógica es `_shared/admin-usuarios.ts`, copia generada de `packages/core/src/admin-usuarios.ts` con `node scripts/copiar-a-funciones.mjs`. | JWT + admin |
| `attendance-admin` | El panel de asistencia y nómina (sólo super admin): personal, horarios, correcciones, reportes y ajustes. Aparte de `attendance` para no arriesgar el checador. Lógica en `_shared/` (copias generadas). | JWT + super admin |
| `attendance-cron` | El reporte semanal de asistencia por correo, con el PDF adjunto: lo que hace hoy `/api/cron/asistencia` en Vercel. La llama `pg_cron` a diario (0047) y sólo manda el día en que empieza la semana; guarda la semana enviada, así que puede convivir con el cron de Vercel sin repetir. Manda por `notify`. | Secreto de Vault (`x-cron-secret`), sin JWT |
| `notify` | `RESEND_API_KEY`, o sea la llave para mandar correos desde el dominio de la joyería. | JWT + personal, o llave de servicio |

La llave de servicio (`SUPABASE_SERVICE_ROLE_KEY`) vive **sólo** aquí y en
Vercel. Nunca en la tienda.

## La puerta de entrada

Las tres usan `service_role`, que se salta la RLS. Lo que las hace seguras no es
la RLS, entonces, sino la comprobación de quién llama, que está en
[`_shared/staff.ts`](_shared/staff.ts). Dos cosas que ahí están explicadas y que
conviene no olvidar:

- **`authenticated` NO significa personal.** Cada clienta de Rewards entra con
  Auth y también es `authenticated`. Que el token sea válido no alcanza nunca.
- **El claim `user_role` del token no decide.** Se escribió al iniciar sesión y
  puede tener horas: a alguien a quien se le quitó el acceso en la mañana le
  seguiría sirviendo en la tarde. El rol se vuelve a leer de la base en cada
  llamada.

## Lo que todavía NO está aquí, y por qué

El plan ([docs/separacion-pos-escritorio.md](../../docs/separacion-pos-escritorio.md))
lista seis funciones. Tres faltan, y no por descuido:

- **`pos-sale`** quedó casi vacía. Era la más grande de las seis, y
  `pos_apply_sale()` (migración 0037) ya hace todo su trabajo dentro de una
  transacción. Lo que queda es una envoltura de veinte líneas, y hasta eso sobra:
  la cajera puede llamar `pos_apply_sale` directo con su JWT, porque la función
  exige `is_staff()` en su primera línea y los RPC de dinero que usa adentro
  siguen cerrados. Se escribirá sólo si aparece una razón concreta.
- **`pos-accounts`** y **`pos-caja`** (apartados, fiado, devoluciones) se escriben
  en la Fase 2, pegadas al trabajo de Electron que las va a llamar. Escribirlas
  hoy sería adivinar su contrato.

Y dentro de las que sí están, falta la **administración**: altas de personal,
roles y permisos, correcciones de marcajes, horarios y nómina. Todo eso sigue
viviendo en las server actions de Vercel y se mueve en la **Fase 3**, con el
resto del admin. Las pantallas que las usan todavía no existen en Electron, así
que adelantarlas sería dejar 600 líneas que nadie llama.

## Un cambio de forma respecto del plan

El plan pedía que `staff-auth` expusiera `lookupEmployee`: número de empleado →
correo enmascarado, para que la pantalla de login diga `na••••••@hotmail.com`.

**No se hizo así.** En Vercel eso es una server action de una pantalla pública y
ya se podía sondear; convertirlo en una Edge Function sin sesión sería dejar un
endpoint dedicado a recorrer los 10 000 números de cuatro dígitos y sacar la
lista del personal con nombre de pila y correo parcial.

En su lugar hay **una sola operación**, `sign_in`, que recibe el número **y** la
contraseña y devuelve la sesión. El correo se resuelve adentro y nunca sale. Un
número que no existe y una contraseña equivocada dan exactamente la misma
respuesta, así que probar números ya no regala nada. La pista enmascarada se
queda en la pantalla web, donde ya estaba; Electron no la necesita, porque ahí
cada quien entra en su propia máquina.

## Las cuatro que se borraron

`create-checkout`, `send-email`, `stripe-webhook` y `sync-process` eran de una
versión vieja y **nunca estuvieron desplegadas** (se comprobó: el proyecto no
tenía ninguna función). No se reutilizaron:

- `stripe-webhook` y `create-checkout` se quedan en Vercel a propósito: son una
  llamada por venta en línea y mover el webhook obligaría a cambiar la URL en
  Stripe.
- `send-email` la reemplaza `notify`. De paso se va un hueco que tenía: pedía
  JWT, pero cualquier `authenticated` —una clienta de Rewards incluida— podía
  mandar un correo con cualquier texto a cualquier dirección, desde el dominio
  de la joyería. Nunca estuvo desplegada, así que no hubo riesgo real.
- `sync-process` la reemplaza la idempotencia de `pos_apply_sale()`.

## Secrets

```bash
supabase secrets set RESEND_API_KEY=re_...
supabase secrets set EMAIL_FROM="Turkana Jewelry <pedidos@turkanajewelry.com>"
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` ya existen en
el runtime.

## Desplegar

`staff-auth` va **sin** verificación de JWT: en el login todavía no hay sesión.
Las otras dos la llevan.

```powershell
supabase functions deploy attendance
supabase functions deploy notify
supabase functions deploy staff-auth --no-verify-jwt
```

## Desplegar SIEMPRE con la CLI, nunca a mano

Con la CLI (los comandos de arriba) el que se sube es el archivo de este
directorio, tal cual. Si se sube el texto a mano —pegado en un panel, o por una
herramienta que pide el contenido en lugar de la ruta— lo que corre en
producción deja de ser lo que dice el repo, y eso ya pasó una vez:

En el primer despliegue de `attendance` se subió una versión escrita de memoria
a la que le faltaba `import { Buffer } from "node:buffer"`. En Deno `Buffer` no
es global, así que esa versión **habría reventado en el primer PIN** —no al
desplegar, no al arrancar: en la primera persona que fuera a marcar—. El archivo
del repo sí lo tenía. Se descubrió al comparar los dos, no al probar.

La moraleja no es "con cuidado": es que el archivo manda. Si hay que desplegar
sin la CLI, después se baja lo desplegado y se compara con el archivo.

## Probar

El PIN de asistencia es el punto delicado: los hashes guardados los hizo
`scrypt` de Node, y aquí los verifica `scrypt` de Deno. Son los mismos
parámetros por omisión, pero eso **hay que comprobarlo con un PIN real** antes de
confiarle el checador a nadie: si no coincidieran, habría que volver a pedirle el
PIN a cada persona.

```powershell
# Marcaje (pide un JWT de personal)
curl -X POST "$env:SUPABASE_URL/functions/v1/attendance" `
  -H "Authorization: Bearer $env:JWT_DE_CAJERA" `
  -H "Content-Type: application/json" `
  --data-raw '{"code":"1","pin":"1234"}'
```

Lo que debe pasar: el primer toque abre la entrada, el segundo dentro de dos
minutos contesta «ya registraste tu entrada hace un momento», y uno más tarde la
cierra. El PIN equivocado cinco veces bloquea cinco minutos. Y la respuesta
**nunca** debe traer el horario: al personal no se le dice si llegó tarde.
