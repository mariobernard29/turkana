# Separar el punto de venta a Electron y dejar en Vercel sólo la tienda

Plan de trabajo. El estado de cada fase se actualiza aquí mismo.

> **Este repositorio es público.** Lo que describa un hueco de seguridad sin tapar, datos
> fiscales o credenciales va en `docs/privado/`, que está en `.gitignore`.

## Contexto

Hoy todo es una sola app Next.js 16 en `apps/web`, desplegada en Vercel: la tienda en
línea, el punto de venta (`/pos`) y el panel admin (~35 pantallas en `/admin`). Supabase
es la única base (Postgres + Auth + Realtime + Storage).

El problema es el gasto de servidor, y no lo generan las ventas sino la forma de
funcionar del POS y del admin:

- **Todo el POS y todo el admin corren en el servidor.** Cada pantalla con datos es
  `force-dynamic`, y cada acción del cajero (`app/pos/actions.ts`, `caja-actions.ts`,
  `account-actions.ts`…) es una *server action* que se ejecuta en Vercel con la llave de
  servicio de Supabase.
- **`app/pos/page.tsx` es `force-dynamic` y pagina TODAS las variantes** con `fetchAll()`
  en el servidor en cada render.
- **`lib/use-live-refresh.ts` llama `router.refresh()`** con cada cambio en `products`,
  `product_variants` o `stock_levels` — o sea, en cada venta de cualquier caja y en cada
  pago de la tienda en línea — más un refresco de respaldo cada 600 s. Cada uno vuelve a
  ejecutar el Server Component completo, que vuelve a leer el catálogo entero.
- **`components/pos/pos-bootstrap.tsx`** llama `processSyncBatch` cada 15 s y
  `getPrinterStatus()` cada 60 s.
- **`proxy.ts` corre en todas las rutas no estáticas**, incluida cada navegación de la
  tienda pública, y hace `auth.getUser()` en cada una.

Una caja abierta ocho horas paga servidor ocho horas, aunque venda diez piezas.

**Resultado buscado:** el punto de venta y el admin pasan a ser una aplicación de
escritorio (Electron) en la PC del mostrador, que habla directo con Supabase. En Vercel
queda sólo la tienda en línea y la caja del iPad. Las funciones del personal quedan
idénticas: cobro, caja y cortes, apartados, fiado, devoluciones, rewards, asistencia,
tickets que salen sin diálogo, caja principal en la PC y caja iPad con su propio turno,
modo sin conexión, y un solo catálogo e inventario compartidos con la tienda.
**La joyería no deja de operar ni un día.**

### Decisiones tomadas

| Tema | Decisión |
|---|---|
| Admin | Dentro de Electron. En Vercel no queda admin. |
| Lógica de dinero e inventario | Se mueve a Supabase, compartida por Electron y el iPad: **funciones plpgsql `SECURITY DEFINER`** llamadas por PostgREST, más 5 Edge Functions sólo para lo que necesita red externa o crypto. |
| Transición | En paralelo, contra la misma base de producción, con el POS web como respaldo. |
| Código | Monorepo: `apps/web`, `apps/pos-desktop`, `packages/core`, `packages/pos-ui`. |
| Equipos | Una sola instalación: la PC del mostrador. |
| Pedidos web en el POS | Nada nuevo. Sólo conservar el catálogo e inventario compartidos, que ya funcionan. |

---

## Arquitectura destino

```
┌─ Vercel ─────────────────┐   ┌─ Supabase ───────────────┐   ┌─ PC del mostrador ────┐
│ tienda en línea          │   │ Postgres + RLS           │   │ Turkana POS (Electron)│
│ /pos  (caja iPad,        │──▶│ funciones plpgsql        │◀──│  renderer: React+Vite │
│        cliente puro)     │   │   SECURITY DEFINER       │   │  main: TCP impresora, │
│ /api/stripe/webhook      │   │ 5 Edge Functions         │   │   SQLite, sesión,     │
│ /login /auth/confirm     │   │ Auth + hook de rol       │   │   outbox, updater     │
└──────────────────────────┘   │ Realtime · Storage       │   └───────┬───────────────┘
                               └──────────────────────────┘           │ TCP :9100
                                                               impresora POS895
```

**Electron, dos procesos con papeles claros.** La regla para el equipo es una sola
frase: *si es una consulta o un `.rpc()`, va en el renderer; si toca disco, red local,
impresora o secretos, va en el proceso principal.*

- **Proceso principal** (Node): la sesión del cajero (`safeStorage.encryptString()` →
  `userData/session.enc`; DPAPI de Windows, ligado a la cuenta de la tienda — no keytar,
  que está sin mantenimiento y es módulo nativo), la identidad del equipo
  (`userData/config.json`, reemplaza la cookie `turkana_register_id`), SQLite, el socket
  TCP a la impresora, el vaciado del outbox y el latido de `printers.last_seen_at`
  **incluso con la ventana minimizada**, y el auto-update.
- **Renderer** (Vite + React 19): los mismos componentes de `components/pos/*`. Habla
  **directo a PostgREST** con el JWT del cajero y llama las funciones privilegiadas por
  `.rpc()`. Realtime vive aquí. `contextIsolation: true`, `nodeIntegration: false`,
  `sandbox: true`, y un `preload` que expone exactamente `auth.*`, `db.*`, `print()`,
  `register.get/set`, `outbox.*`, `app.version`.

**Por qué el renderer habla directo a la base.** La RLS ya está completa para el
personal: `0012_rls.sql` tiene `for all using (is_staff())` en `cash_registers`,
`cash_sessions`, `cash_movements`, `cash_drops`, `expenses`, `credit_accounts`,
`credit_transactions`, `layaways`, `layaway_payments`, `returns`, `service_sales`,
`devices`, `sync_queue`, `orders`, `order_items`, `payments`, `shipments`, `piercings`,
`coupons`. Pasar los datos por IPC no agregaría seguridad —el token es el mismo— y
obligaría a reinventar un canal tipado para los 20 sitios de llamada del POS, perdiendo
Realtime en el renderer. Lo que no debe estar en el renderer es el **refresh token**, y
de eso se encarga el main.

**El acoplamiento del POS con Next es mínimo y ya está medido:** `next/navigation`
(`useRouter`) en 5 archivos (`pos-bootstrap`, `pos-close`, `pos-open`,
`pos-register-picker`, `pos-sale`), `next/link` en 1 (`attendance-kiosk`) y `next/image`
en 1 (`pos-sale`). Unas 30 líneas de cambio.

### La llave de servicio no llega a la PC

Hoy `SUPABASE_SERVICE_ROLE_KEY` la usa `lib/supabase/admin.ts` en todo el POS y todo el
admin. Después queda en dos sitios controlados: variables de Vercel (sólo para el webhook
de Stripe) y secretos de Edge Functions. En la PC de la tienda los únicos datos sensibles
serán la URL y la llave anon de Supabase —públicas por diseño— y la IP de la impresora.

| Uso privilegiado de hoy | Destino |
|---|---|
| Los 10 RPC revocados en `0031_rpc_solo_servidor.sql` (`decrement_stock`, `charge_credit`, `pay_credit`, `pay_layaway`, `reserve_stock`, `release_reserved`, `redeem_rewards`, `credit_rewards`, `reverse_credit_charge`, `expire_rewards`) | **Siguen revocados.** Los llaman las funciones plpgsql nuevas, que son las únicas con `grant execute to authenticated`. El privilegio queda *dentro* de la base. |
| Inserts a `notifications` y `audit_logs`, updates de `app_settings` (sin política de escritura) | Dentro de esas mismas funciones `SECURITY DEFINER`. No se abren políticas de escritura amplias. |
| Inserts a `payments` (¡uno por cada forma de pago de cada venta!) y a `cash_movements` | Dentro de `pos_apply_sale`: `payments` **no tiene política de escritura**, así que sin esto no se puede cobrar. |
| Escrituras de `stock_levels`, `inventory_movements`, `products`, `product_variants` | **Ninguna escritura de stock desde el cliente**, aunque el cajero sí tenga `inventario.ajustar` (lo tiene): todo por `decrement_stock` / `reserve_stock` dentro de las funciones definer, para que las existencias y su bitácora se muevan juntas y en una sola transacción. |
| `attendance_*` (RLS activa **sin ninguna política**, ver `0032_asistencia.sql:63-65`) y el hash scrypt del PIN | Edge Function `attendance`. No se abren políticas: el hash del PIN no debe ser legible por un cajero. |
| `auth.admin` (alta/baja de personal; número de empleado → correo) | Edge Functions `staff-admin` y `employee-lookup` |
| Resend (cortes, stock bajo, pedidos, guías, nómina, cupones) | Edge Function `notify` |
| Stripe (checkout y webhook) | Se queda en Vercel, intacto |
| Storage (subida de imágenes) | Políticas de bucket para `is_staff()` + cliente del usuario, como ya hace `lib/upload.ts` |

---

## Lo que hay que crear en Supabase

### Por qué plpgsql y no Edge Functions para el dinero

**Edge Function sólo si necesita red externa (Resend, Stripe), la API de `auth.admin`, o
crypto que Postgres no tiene (scrypt). Todo lo demás, plpgsql.** Es transaccional, es una
sola ida y vuelta —importa con el internet de la colonia—, no tiene arranque en frío, no
cobra invocaciones, y no obliga a replicar en TypeScript las validaciones que ya están en
SQL. Una Edge Function con `service_role` que replicara los 12 pasos de la venta
**seguiría sin ser transaccional**: el mismo problema, en Deno.

Las 4 Edge Functions que ya existen (`create-checkout`, `send-email`, `stripe-webhook`,
`sync-process`) son código muerto de una versión vieja: se borran.

### Funciones de Postgres (migraciones `0036`–`0041`)

Todas: `security definer`, `set search_path = public`, primera línea
`if not is_staff() then raise exception 'FORBIDDEN'; end if;`,
`grant execute to authenticated`, revocado a `anon`.

| Función | Reemplaza | Entrada → salida |
|---|---|---|
| **`pos_apply_sale(p jsonb)`** | `applySale` + `chargeSale` + el cuerpo de `processSyncBatch` | `{client_op_id, device_id, session_id, items[], services[], payments[], customer_id, discount{}, credit{}}` → la misma forma que `SaleResult` hoy, para que la interfaz no cambie |
| `pos_open_session(p jsonb)` | `openSession` | conserva el manejo del choque `23505` del índice de `0023_single_open_session.sql` |
| `pos_close_session(p jsonb)` | `closeSession` | devuelve `{expected_cash, counted_cash, difference, report jsonb}`; inserta la notificación adentro, y el correo lo dispara el cliente llamando `notify` con ese `report` |
| `pos_precut`, `pos_cash_drop`, `pos_cash_entry` | `precut`, `createCashDrop`, `registerCashEntry` | iguales, con el comprobante en el `jsonb` de salida |
| `pos_register_return`, `pos_register_exchange` | `registerReturn`, `registerExchange` | el `decrement_stock` del cambio queda en la misma transacción |
| `pos_layaway_create`, `pos_layaway_payment`, `pos_layaway_convert` | `createLayawayFromCart`, `addLayawayPayment`, `convertLayaway` | `reserve_stock` + `release_reserved` + `pay_layaway` dejan de compensarse a mano |
| `pos_credit_account_create`, `pos_credit_payment` | `createCreditAccount`, `addCreditPayment` | — |
| `app_setting_set(key, value)` | las escrituras de `app/admin/ajustes/*` | con `has_permission('ajustes.editar')` |

**Las lecturas no llevan envoltura.** `getCajaInfo`, `getSessionTotals`,
`getAccountsData`, `searchCustomers`, `getOpenSessionInfo`, `getCashCutReceipt`,
`getPrinterStatus` y la carga de `app/pos/page.tsx` pasan a ser consultas PostgREST desde
el cliente, reutilizando `cash.ts`, `cash-report.ts`, `sale-items.ts` y `paginate.ts` tal
cual — ya reciben el cliente como parámetro, que es exactamente por lo que se pudieron
mover a `packages/core` sin tocarlos.

### `applySale` → `pos_apply_sale`: por qué es el cambio de mayor retorno

Hoy `app/pos/actions.ts` hace 12 idas y vueltas por venta, sin transacción, y compensa a
mano. Los agujeros que ya tiene, hoy, antes de este proyecto:

- Si `decrement_stock` falla en la **tercera** línea de un ticket de cinco, borra la orden
  y revierte el crédito, pero **no devuelve el stock de las dos primeras líneas**: el
  inventario queda corto y nadie se entera.
- `order_items`, `service_sales` y `audit_logs` se insertan sin revisar el error; si
  fallan, la orden queda sin renglones.
- Si el insert a `cash_movements` falla, la venta queda registrada y **fuera del corte**, y
  el único recurso es el mensaje *"avisa a administración"*.
- `processSyncBatch` consulta `sync_queue.status` y *después* aplica la venta: dos
  pestañas, o el vaciado de 15 s solapándose consigo mismo, pueden **duplicar una venta
  offline**.

Una sola función plpgsql cierra los cuatro: todo o nada, y el `insert into sync_queue`
sucede *dentro* de la misma transacción, así que el índice único
`(device_id, client_op_id)` pasa a ser el candado de idempotencia en vez de un chequeo
optimista. El `raise exception 'STOCK_INSUFICIENTE'` que ya emite `decrement_stock` sube
solo y el cliente lo traduce a `conflict`.

Cuesta unas 350 líneas de plpgsql. Se despliega en la Fase 2 y **las server actions
actuales pasan a llamarla**, así corre en producción con la interfaz de hoy semanas antes
de que exista Electron. Revertir es una migración que restaura la versión anterior: no
hay que redesplegar nada.

### Edge Functions (5 nuevas)

| Función | Reemplaza | Contrato |
|---|---|---|
| `attendance` | `app/pos/attendance-actions.ts`, `app/admin/asistencia/actions.ts`, `lib/attendance-data.ts` | `{action:'punch', code, pin, device_id}` → `{ok, kind:'in'|'out', name, at}`; además `report`, `edit`, `upsert_employee` con `super_admin`. Conserva `MAX_FAILS`, `LOCK_MS`, `DOUBLE_TAP_MS` y el scrypt de `lib/attendance-pin.ts` (Deno tiene `node:crypto`). |
| `staff-admin` | `app/admin/ajustes/user-actions.ts` | `{action:'create'|'update'|'disable'|'reset_password'}`, validando `has_permission('usuarios.crear')` |
| `employee-lookup` | `lookupEmployee` de `app/login/actions.ts` | `{code:'1234'}` → `{email}`. Invocable con la llave anon porque es pre-login, con límite por IP. *(Mejora a futuro: guardar el correo en `profiles` y matar la función.)* |
| `notify` | `lib/email.ts`, `lib/admin-alerts.ts`, `lib/attendance-email.ts`, `lib/coupon-email.ts` | `{kind, payload}` → `{ok, sent[]}`. `RESEND_API_KEY` como secreto de Supabase. |
| `attendance-cron` | `app/api/cron/asistencia/route.ts` + el cron de `vercel.json` | la dispara `pg_cron` con `pg_net` a las 14:00 UTC |

---

## Monorepo

```
turkana-sistema/
  package.json                 workspaces: ["apps/*","packages/*"]   ✅ hecho
  packages/core/               lógica pura: sin Next, sin Node        ✅ hecho
    src/{escpos,receipt-layout,logo-raster,cash-receipt,print}.ts
    src/{payments,cash,cash-report,sale-items,inventory,orders,customers}.ts
    src/{dates,business,pos-register,slug,utils,attendance,paginate}.ts
    src/pos-client.ts          ← la capa que reemplaza los imports de server actions
    src/database.types.ts      ← único origen de los tipos generados
  packages/pos-ui/             los componentes del POS, compartidos por Electron y el iPad
  apps/web/                    tienda + caja iPad (Next, Vercel)
  apps/pos-desktop/            Electron
    electron/{main,preload,printer,print-queue,db,session,config,updater}.ts
    src/                       renderer: router propio, pantallas POS y admin
  supabase/  tools/  docs/
```

**Herramientas:** npm workspaces + Vite (electron-vite) + electron-builder NSIS. Nada de
pnpm ni Turborepo en la primera iteración: cada herramienta nueva son horas de depuración
que no le dan nada a la tienda.

**Next dentro de Electron es la peor opción aquí:** exigiría `next start` —un servidor
Node en la PC del mostrador— para conservar las server actions y `force-dynamic`, o sea
justamente el problema del que estamos huyendo, pero sin el CDN de Vercel. Y
`output: 'export'` no soporta server actions, así que habría que reescribir la capa de
datos igual, arrastrando Next de pasada.

**No van a `core`:** `lib/auth.ts` (usa `redirect` de Next), `lib/supabase/{server,admin,
middleware}.ts`, `lib/stripe.ts`, `lib/email.ts` (se vuelve `notify`),
`lib/attendance-pin.ts` (se va a la Edge Function), `lib/upload.ts`, y por ahora
`lib/settings.ts` y `lib/reports.ts`, que instancian el cliente admin por dentro y se
refactorizan en la fase del admin.

**`packages/core/src/pos-client.ts` es la pieza que hace barato todo esto.** Exporta
funciones con **las firmas de hoy** (`chargeSale(input): Promise<SaleResult>`,
`getCajaInfo`, `createCashDrop`, `punch`, `enqueuePrint`…) implementadas sobre `.rpc()`,
Edge Functions y PostgREST, recibiendo el cliente por inyección
(`createPosClient(supabase, { print, registerId })`). Los 20 sitios de llamada en
`components/pos/*.tsx` cambian el import y nada más.

**Vercel con monorepo:** Root Directory en la raíz, `npm ci`,
`npm -w turkana-web run build`, Output `apps/web/.next`, y `vercel.json` a la raíz. Se
prueba en el preview deploy de la rama antes de tocar producción.

---

## Impresión

Hoy: la app arma bytes ESC/POS, los encola en base64 en `print_jobs`, y
`tools/print-agent/agent.mjs` (279 líneas de Node, con llave anon + un usuario de
personal, sin `service_role`) los recoge por Realtime y los vuelca al puerto 9100. El
sentido está invertido porque desde la nube no se alcanza una IP de la tienda.

Después:

1. **Camino directo.** `electron/printer.ts` abre el socket al 9100 y escribe. **Con un
   mutex en memoria**: la POS895 acepta **una sola conexión TCP a la vez**, y hoy eso lo
   garantiza el agente por ser un único proceso; en cuanto hay dos emisores hay que
   serializar. Instantáneo, y **funciona sin internet** porque la impresora está en el LAN.
2. **La cola sobrevive, y el agente se mete dentro de Electron.** `electron/print-queue.ts`
   hereda el worker completo de `agent.mjs`: Realtime filtrado por `printer_id`, reclamo
   con update condicional, latido, repesca de atorados y limpieza. Se activa con una
   bandera. **El agente viejo y este worker pueden correr a la vez sin peligro**, porque el
   reclamo es un `update … where status='pending'`: el que pierde la carrera no imprime.
   Lo único que se pisan es `last_seen_at`, que es inofensivo.
3. **Estado real de la impresora, mejor que hoy.** En vez de depender del latido, el main
   hace un *probe* TCP de 300 ms al 9100 y responde "contesta / no contesta".
4. **Respaldo en tres pasos**, con el mismo `ReceiptData`: (a) TCP directo, 4 s de
   espera; (b) si falla y hay internet, encolar en `print_jobs` —por si quien está caído
   es el cable local y el agente sí la alcanza—; (c) `BrowserWindow` oculta +
   `webContents.print({ silent: true })` con el HTML de 42 columnas. **Cero diálogos**,
   que es el requisito. Sólo si no hay impresora de Windows configurada sale el diálogo
   del sistema, como último recurso. El iPad conserva los pasos (b) y (c), que es lo único
   que puede hacer.

---

## La caja del iPad en Vercel

`/pos` se queda, convertido en caja del iPad y pensado para costar casi nada:

1. `app/pos/page.tsx`: fuera `force-dynamic`, fuera `loadPos()` y `createAdminClient()`.
   Queda una página que renderiza el *shell* de `@turkana/pos-ui`. El `fetchAll()` de
   variantes se ejecuta **en el iPad**, contra PostgREST con el JWT del cajero (lo permiten
   `variants_public_read` + las políticas de staff).
2. `app/pos/layout.tsx`: `currentRegisterName()` deja de usar cookie + cliente admin y
   pasa a leer el `registerId` de `localStorage` (que `lib/offline/device.ts` ya espeja).
3. Los imports de server actions en `components/pos/*` pasan a `pos-client`; los 7
   archivos de `app/pos/*actions.ts` se borran al final.
4. **Fuera `useLiveRefresh` del POS.** La suscripción Realtime se queda, pero actualiza
   estado de React en vez de llamar `router.refresh()`. Cero invocaciones.
5. `pos-bootstrap.tsx`: el estado de impresora pasa de 60 s a 180 s, y el vaciado del
   outbox de 15 s a reactivo al evento `online` + 60 s.
6. **`proxy.ts`: reducir el matcher** a `['/pos/:path*','/admin/:path*','/rewards/cuenta/:path*','/auth/:path*']`.
   Hoy corre en toda la tienda pública. Es el ahorro más fácil del plan y no depende de
   ninguna otra fase.
7. `vercel.json` se borra cuando `pg_cron` quede comprobado.

Impresión y offline en el iPad no cambian: no puede abrir sockets TCP, así que conserva
`print_jobs` + el respaldo por diálogo, y conserva Dexie + Service Worker + PWA. De hecho
mejora, porque con la página estática el *app shell* se cachea de verdad en vez de depender
de un render de servidor. Su outbox se vacía llamando `pos_apply_sale` una op a la vez,
idempotente por `client_op_id`.

---

## Modo sin conexión en Electron

| Hoy (navegador) | En Electron |
|---|---|
| Dexie/IndexedDB `turkana_pos` v2 | **SQLite en el proceso principal**, `userData/turkana.db`: `catalog`, `outbox`, `kv`. Empezar con `node:sqlite` (sin módulo nativo) y caer a `better-sqlite3` sólo si falta algo. |
| Service Worker, sólo en producción | No existe: el bundle del renderer ya está en disco. Ésta es la ganancia grande — hoy el POS offline depende de que el SW haya cacheado y de que el navegador no haya purgado nada. |
| `enqueueSale` → outbox → `processSyncBatch` cada 15 s desde la interfaz | `outbox.enqueue()` → SQLite; el **main** vacía con espera creciente (2 s, 5 s, 15 s, 60 s, tope 5 min), disparado por el evento `online` y por un temporizador, **aunque la ventana esté minimizada**. El estado vuelve al renderer por IPC y pinta el mismo distintivo de hoy. |
| Catálogo: dos caminos (servidor vs caché) que pueden divergir | El main refresca `catalog` al arrancar y cada 10 min; el renderer **siempre** lee de SQLite y aplica encima los cambios de Realtime. Un solo camino. |
| Sesión | El refresh token cifrado en disco permite abrir la app sin internet y seguir cobrando. Si caducó por inactividad larga, el POS **sigue vendiendo a la cola** y pide credenciales sólo para sincronizar. **Hay que escribirlo así**, o alguien va a programar un "login obligatorio al abrir" y romper el modo sin conexión. |

**Lo que NO funciona sin conexión, y hay que decírselo al personal:** apartados, fiado,
canje de Rewards, devoluciones, cambios y el corte de caja. Todos necesitan saldo
autoritativo del servidor. La interfaz debe deshabilitar esos botones con un mensaje claro
cuando no hay red; hoy el comportamiento es ambiguo.
> **Hecho (10 dic 2026):** apartados, fiado y Rewards ya estaban apagados sin red; ahora el
> menú de la venta también apaga gastos/ingresos, cambios, resguardo/precorte, corte y
> asistencia, con "necesita internet" a la vista. Lo comparten la web, `/caja` y la app.

---

## Fases

Regla transversal: **el POS web sigue vivo contra la misma base de producción hasta la
Fase 8.** Ninguna fase borra código del POS web antes de que el personal apruebe la
siguiente. Cada fase es un cambio desplegable y reversible.

### F0 · Red de seguridad y medición · 1–2 días
- Respaldo completo (`pg_dump`) y comprobar la restauración en un proyecto de rama.
- ✅ **Inventario de brechas de RLS leído de producción.** Vive en
  `docs/privado/f0-brechas-rls.md`, **fuera de git a propósito**: describe un hueco sin
  tapar de un sistema en uso y este repositorio es público. Si no lo tienes, se regenera
  consultando `pg_policies` y la tabla `role_permissions`.
- Falta la mitad dinámica: un script **de sólo lectura** que se autentique como cajero
  real y ejecute las ~40 consultas que hoy hace el POS con `service_role`, para cazar lo
  que las políticas permiten en teoría pero una consulta concreta rompe. Necesita un
  usuario de prueba con rol `cajero` y se corre contra una rama de Supabase.
- Tomar la línea base de Vercel (invocaciones y GB-h por ruta, 30 días), para poder
  demostrar el ahorro.
- **Listo cuando:** existe el reporte de brechas de RLS (hecho) y la línea base de costo.

### F1 · Monorepo, sin cambio funcional · 2–3 días — ✅ la parte de `core` ya está hecha
- ✅ `package.json` raíz con workspaces; `packages/core` creado moviendo 18 módulos, con
  re-exports de una línea en `apps/web/lib/*.ts` para no tocar cientos de imports;
  `transpilePackages` en `next.config.ts`; instalación limpia y hoisteada; `tsc --noEmit`
  y `next build` pasando desde la raíz con el mismo mapa de rutas.
- Falta: mover `vercel.json` a la raíz y ajustar en Vercel el Root Directory, el Install
  Command y el Build Command. **Comprobar en el preview deploy de la rama antes de
  mezclar a `main`.**
- Falta: reducir el matcher de `proxy.ts` (ahorro inmediato y aislado).
- **Listo cuando:** el preview deploy se comporta igual, `/pos` y `/admin` funcionan, y
  producción lleva un día desplegada sin incidentes.

### F2 · La base toma la lógica · 3–5 días — fase de doble camino
- Migraciones `0036`–`0041`: las funciones de arriba, más los `grant` que falten.
- **Las server actions actuales se reescriben para llamarlas** (siguen con `service_role`,
  siguen en Vercel, la interfaz no cambia). `applySale` pasa de 250 líneas a una llamada
  `.rpc('pos_apply_sale')`. Ésta es la doble escritura que hace falta, y sale gratis: una
  sola ruta de datos, dos clientes.
- **Listo cuando:** una semana de ventas por `pos_apply_sale`, cuadrando los cortes
  diarios contra los del mes anterior, sin notificaciones de conflicto nuevas y sin
  diferencias inexplicadas en los precortes del personal.

### F3 · `pos-client` y el POS web sin `service_role` · 2–3 días

> **Avance (9 dic 2026):** todo el POS pasa por `NEXT_PUBLIC_POS_RPC`, checador incluido.
> - Caja de un día (venta, abrir turno, resguardo, gasto/ingreso, precorte, corte): migración
>   `0042`, **aplicada** y probada 12/12.
> - Apartados (crear, abonar, entregar), fiado (abrir cuenta, abonar), cambios y los avisos
>   de la cola sin conexión: migración `0043`, **aplicada** (cuerpos verificados contra el
>   archivo) y probada 15/15 contra lo aplicado. De paso arregla tres cosas de hoy: un apartado cuyo anticipo falla ya
>   no deja el apartado ni la reserva; un cambio sin existencias ya no reingresa la pieza
>   devuelta; no se abre una segunda cuenta de fiado activa para la misma clienta.
> - Clientes, impresión, panel de cuentas y la pantalla de corte no necesitan función: la
>   RLS ya deja al personal (comprobado como cajera). Su lógica se movió a `packages/core`
>   (`pos-customers`, `print-queue`, `pos-accounts`, `pos-comprobantes`) y la usan los dos
>   caminos.
> - Checador: por la Edge Function `attendance`. Comprobado en producción que el scrypt de
>   Deno da lo mismo que el de Node (vector del RFC 7914 y un PIN con sal fija), así que los
>   PIN guardados sirven sin volver a pedirlos.
> - Sigue por server action sólo elegir/olvidar caja (escriben la cookie que lee el
>   servidor; se va con `/pos` a cliente puro en F7).
> - **Falta para cerrar F3:** el turno real en el iPad con la bandera encendida.
- `packages/core/src/pos-client.ts` con las firmas de hoy.
- Bandera `NEXT_PUBLIC_POS_RPC=1`: con ella, los componentes usan `pos-client` (JWT del
  cajero); sin ella, las server actions. Se prueba en preview, luego un día **sólo en el
  iPad**, luego en todo.
- Aquí es donde revientan las brechas de RLS que haya quedado: **en Vercel, con reversión
  de un clic, antes de que exista Electron.**
- **Listo cuando:** un turno completo en el iPad con la bandera encendida: venta en
  efectivo y con tarjeta, apartado, abono, fiado, devolución, cambio, canje de Rewards,
  precorte, corte y checador.

### F4 · `packages/pos-ui` · 2 días
Mover `components/pos/*` y los `components/ui/*` que usan; quitar `next/navigation`,
`next/link` y `next/image` (7 archivos, ~30 líneas).
**Listo cuando:** el POS web se ve y se comporta igual, con la bandera de F3 encendida.

> **Avance (9 dic 2026):** hecho el movimiento. `packages/pos-ui` tiene los 16 componentes
> de `components/pos`, más `print-direct` y `offline/*`, y no importa nada de Next. Lo que
> cambia entre apps lo pone cada una con `configurarPos()` (`plataforma.tsx`): la API
> (`api.ts`, con la forma de `pos-client` sin la conexión), `useRouter`, `useLiveRefresh`,
> `Link`, `Image` y la URL de las fotos. En la web lo pone `apps/web/lib/pos-plataforma.tsx`
> y se entra por `apps/web/components/pos.tsx`; tsc comprueba que los dos caminos del
> interruptor tienen la forma que esperan los componentes. Tailwind lee el paquete con
> `@source` en `globals.css`. Falta verlo en pantalla en el preview, con y sin la bandera.

### F5 · Electron con el POS · 4–6 días
`apps/pos-desktop` completo: main con sesión, configuración, SQLite, impresora, worker de
cola (apagado), updater; preload con `contextBridge`; renderer con `pos-ui` + `pos-client`.
Se instala en la PC **junto** al acceso directo del POS web.
**Listo cuando:** dos turnos completos reales cobrados desde Electron con el POS web
abierto como respaldo, tickets sin diálogo, y una prueba de 15 minutos sin internet con 3
ventas que reaparecen **exactamente una vez** al reconectar.

> **Avance (9 dic 2026):** arrancó `apps/pos-desktop` (Electron 45 + Vite 8). Ya hay:
> entrar por `staff-auth`; sesión cifrada con `safeStorage` en `userData/session.enc`; la
> caja del equipo en `userData/config.json`; elegir caja, abrir turno y cobrar con los
> componentes de `pos-ui` y la carga de `core/pos-pantalla` (la misma que usa ahora la
> web); impresión directa por TCP con una conexión a la vez, cola de respaldo y ticket
> HTML sin diálogo; checador por la Edge Function. La app abre y pinta la entrada;
> falta probar el resto con una cuenta real. Después: la cola sin conexión y una copia
> de la última carga en SQLite del proceso principal (`node:sqlite`), y arranque sin
> internet con esa copia, aunque el token haya vencido. Luego: la app vacía
> `print_jobs` y late en `printers` (puede convivir con el agente), instalador NSIS con
> electron-builder y actualizaciones desde releases de GitHub (se instalan al cerrar).
> Pendiente: probar todo con una cuenta real, publicar el primer release (necesita un
> token de GitHub del usuario), firma de código y fuentes.
> Detalle en `apps/pos-desktop/README.md`.

### F6 · Admin dentro de Electron · 5–8 días (la fase más grande)

> **Avance (9 dic 2026):** en `apps/pos-desktop/renderer/admin/` ya hay barra lateral con
> las mismas rutas, dashboard y ventas (lista, detalle, reimprimir), con loaders
> compartidos en `core/admin-dashboard` y `core/admin-ventas` que también usa la web.
> Probado con un usuario de prueba (rol gerente) contra producción: lee con su sesión y
> la RLS deja ver lo mismo. Lo demás abre la web en el navegador. Después: productos e
> inventario, reusando **tal cual** los componentes de `apps/web/components/admin` (alias
> de Vite: las server actions se cambian por `renderer/acciones/` sobre
> `core/admin-catalogo` y `core/admin-inventario`). Los movimientos de inventario ahora
> comparan y cambian la existencia (no pisan una venta hecha en medio). Luego clientes,
> apartados y créditos; cancelar un apartado con la sesión del personal pide la
> migración `0044_cancelar_apartado.sql` (todo en una transacción; probada con
> `supabase/pruebas/cancelar_apartado.sql`, aplicada en producción el 2026-12-09). Luego
> perforaciones y rewards; los correos (seguimientos, cupones) siguieron en la web hasta
> el 10 dic 2026, cuando pasaron a la Edge Function `notify` (ver el avance de F7), y el aviso al dashboard de un seguimiento por
> WhatsApp no se crea con la sesión del personal (notifications sólo deja leer; va en
> `0036`). Después reportes (indicadores, piezas, cortes, movimientos y sus PDF, que
> ahora se arman en `core` sin APIs de Node). Luego ajustes (cajas, impresoras, negocio,
> contenido); escribir `app_settings` y crear avisos con la sesión pide la migración
> `0045_ajustes_y_avisos_con_sesion.sql` (probada con `supabase/pruebas/ajustes_y_avisos.sql`,
> aplicada en producción el 2026-12-10). Luego usuarios y permisos, por la
> Edge Function nueva `staff-admin` (la lógica vive en `core/admin-usuarios.ts`; la función lleva
> una copia que genera `scripts/copiar-a-funciones.mjs`). Luego asistencia y nómina, por la Edge
> Function nueva `attendance-admin` (aparte del checador `attendance`; lógica en
> `core/attendance-data.ts` y `core/admin-asistencia.ts`). Luego cancelar una venta y corregir
> sus formas de pago: la migración `0046_cancelar_venta.sql` (`pos_sale_cancel` y
> `pos_sale_update_payments`, una transacción cada una; probada con
> `supabase/pruebas/cancelar_venta.sql`, aplicada en producción el 2026-12-10). La web y la app
> llaman las mismas funciones desde `core/admin-ventas.ts`. Luego el Excel del catálogo: la
> lógica pasó a `core/admin-excel.ts` (y el formato a `core/products-excel.ts`); ExcelJS corre
> en la app con su versión de navegador y la sesión de quien entró (la RLS pide
> `inventario.ajustar`). Desde la app no se anota la importación en `audit_logs` (la RLS no deja
> escribir la bitácora al personal); desde la web sí.

- **F6a** pantallas de lectura (ventas, reportes, inventario, clientes, asistencia).
- **F6b** escrituras de catálogo e inventario (`productos/actions.ts`, las 619 líneas de
  `excel-actions.ts`). Los permisos ya están comprobados: `admin` y `super_admin` tienen
  `inventario.ajustar`.
- **F6c** ajustes, cajas e impresoras, alta de personal (→ `staff-admin`), asistencia
  (→ `attendance`).
- `/admin` en Vercel sigue en pie **toda** la fase.
- **Listo cuando:** el dueño trabaja una semana sólo en el admin de Electron y no abre
  `/admin` en Vercel ni una vez.

### F7 · Adelgazar Vercel · 2–3 días
`/pos` a cliente puro (los 7 puntos de arriba); `pg_cron` + `attendance-cron` corriendo
**una semana en paralelo** con `/api/cron/asistencia` y comparando resultados antes de
borrar la ruta y `vercel.json`; borrar `app/admin/**` sólo con el visto bueno de F6.
**Listo cuando:** el reporte de 7 días de Vercel muestra la caída contra la línea base de
F0, y la tienda sigue vendiendo.

> **Avance (10 dic 2026):** listo `attendance-cron` (desplegada) y la migración
> `0047_cron_asistencia.sql` (**aplicada el 10 dic 2026**; una llamada de prueba desde la base respondió bien): habilita
> `pg_cron` y `pg_net`, crea en Vault un secreto que nunca sale de la base y programa la
> llamada a las 14:30 UTC, media hora después de Vercel. El correo y el PDF los arma
> `core/attendance-email.ts`, el mismo que usa la web. Como se guarda la semana enviada, las
> dos pueden correr juntas una semana: la segunda dice "ya se envió esta semana" en los logs
> de la función. Primer envío compartido: miércoles 16 dic 2026. Después se borra el cron de
> `vercel.json` y la ruta.
>
> **Avance (10 dic 2026, 2):** la caja del iPad sin servidor existe como ruta **nueva**,
> `/caja`, y `/pos` no se tocó: el personal puede probarla sin perder la de siempre.
> `/caja` sale del build como página estática (Vercel sólo entrega archivos). La arma
> `components/caja/caja-app.tsx`, la pareja web de `apps/pos-desktop/renderer/app.tsx`:
> misma carga (`core/pos-pantalla`) con la sesión de la cajera, todo por `pos-client`
> (sin depender de `NEXT_PUBLIC_POS_RPC`), la caja del equipo en `localStorage`, refresco por
> Realtime que vuelve a pedir los datos a la base (no `router.refresh()`), fotos con `<img>`
> (sin el optimizador de imágenes de Vercel) y la última carga guardada para abrir sin
> internet. Los tickets van a `print_jobs` como hoy. El Service Worker (`turkana-pos-v5`)
> guarda también `/caja`. Así quedan los puntos 1–4 de arriba (el 6 ya estaba); y el 5: impresora
> cada 180 s y reintento de la cola cada 60 s. De paso, el login conserva `redirect` tras un
> error y sólo acepta rutas del propio sitio.
> **Probado:** build (○ estática), sin sesión manda a `/login?redirect=/caja`, y un número de
> empleado equivocado vuelve con el destino. **No probado:** la caja con sesión en el
> navegador (es el mismo camino que la app de escritorio, ya probado con el usuario de
> prueba). **Falta:** que el iPad la use un turno; después, apuntar su acceso directo a
> `/caja`, y quitar `force-dynamic` y las server actions de `/pos` cuando ya nadie la abra.

> **Avance (10 dic 2026, 3):** la app de escritorio ya no abre el navegador para ningún
> correo. `notify` (v3) suma dos plantillas de clienta, `piercing_followup` y
> `rewards_coupon`, armadas con el mismo código que la web (`core/piercing-email.ts`,
> `core/coupon-email.ts`, copiados a `_shared`); escapa lo que viene de quien llama y sólo
> acepta fotos del Storage del proyecto. El estado de los pedidos en línea, la guía y los
> correos de pedido viven en `core/admin-ventas.ts` con quien manda el correo como
> parámetro: la web sigue mandando por Resend, la app por `notify`. El reporte de
> asistencia y el correo de prueba van por `admin_alert`. Comprobado sin mandar correos:
> el HTML de la web quedó idéntico byte por byte, y `notify` corrida en local con Resend
> simulado da el mismo HTML que la web.

### F8 · Apagar y limpiar · 1–2 días
El personal aprueba por escrito. `/pos` queda para el iPad y **no se borra nunca**: es el
plan de contingencia si la PC muere. Activar el worker de cola en Electron; quitar
`tools/print-agent` del arranque de Windows dejándolo instalado como botón de emergencia.
Borrar las 4 Edge Functions muertas y `lib/supabase/admin.ts` de todo salvo el webhook.
Actualizar `docs/instalacion-en-tienda.md`, `docs/manual-de-uso.md` y
`docs/lanzar-la-tienda.md`.

| # | Fase | Días |
|---|---|---|
| F0 | Red de seguridad, brechas de RLS, línea base | 1–2 |
| F1 | Monorepo + `packages/core` + matcher del proxy | 2–3 |
| F2 | Funciones plpgsql; las actions pasan a llamarlas | 3–5 |
| F3 | `pos-client` + POS web con JWT de cajero (bandera) | 2–3 |
| F4 | `packages/pos-ui` | 2 |
| F5 | Electron con el POS | 4–6 |
| F6 | Admin dentro de Electron | 5–8 |
| F7 | Adelgazar Vercel | 2–3 |
| F8 | Apagar el POS web, limpieza y documentación | 1–2 |
| | **Total** | **22–34 días** |

Más **2 o 3 semanas de calendario** que no son días de trabajo: los periodos de
observación (la semana de F2, la de F6, la del cron en F7, los tres turnos de aprobación).
No se comprimen: son lo que compra la seguridad de la operación.

**Si el gasto aprieta ya:** F0 + F1 + el matcher de `proxy.ts` + los intervalos de
`pos-bootstrap.tsx` se pueden hacer en la primera semana y medir. Es medio día de trabajo
real y baja invocaciones de toda la tienda.

---

## Riesgos y cómo se cubren

**1. El claim `user_role` y el hook de auth.** `custom_access_token_hook` está registrado
en el dashboard, no en las migraciones, y depende de `auth_admin_read_profiles` /
`auth_admin_read_roles` (`0012_rls.sql:178-180`). Si el claim no llega, `is_staff()` es
falso y **todas las consultas devuelven 0 filas sin error**: el POS se vería *vacío*, no
*sin permiso* — el peor modo de falla posible. Mitigación: al arrancar el renderer,
decodificar el JWT y abortar con un mensaje explícito si falta `user_role`; agregar esa
comprobación a `/api/health`; y documentar el registro del hook en `BACKEND_SETUP.md`,
porque hoy no es reproducible desde las migraciones.
> **Hecho (10 dic 2026):** `core/token-rol.ts` lee el claim; la app de escritorio y `/caja`
> se niegan a abrir la caja sin él y dicen qué revisar. El registro del hook está en
> `supabase/README.md`. `/api/health` no lo comprueba: sin sesión no hay token que leer.

**2. Quitar `service_role` rompe lo que hoy se salta la RLS.** Ya está inventariado
contra la base de producción. Lo que **deniega** —y por tanto se puede nombrar aquí sin
riesgo— son las tablas que el sistema escribe y que sólo tienen política de lectura:
`payments`, `audit_logs`, `notifications`, `app_settings`, más las 3 de asistencia, que
tienen RLS y cero políticas. La de `payments` es la grave y no estaba prevista:
`applySale` inserta un renglón por cada forma de pago de cada venta, así que sin cerrarla
**no se puede cobrar**. Todas quedan dentro de funciones definer o de Edge Functions.

El inventario también encontró **un permiso mal asignado que hay que corregir en la `0036`,
antes de la F3**. Como es un hueco todavía abierto en un sistema en uso y este repositorio
es público, el detalle vive fuera de git, en `docs/privado/f0-brechas-rls.md`. Ahí está
también la mitad que falta de la F0: ejecutar las consultas del POS autenticado como
cajero real, en una rama de Supabase.

**3. Mover el POS a RLS ensancha la superficie.** Hoy el `service_role` vive en el
servidor y el cajero sólo puede hacer lo que la interfaz le ofrece. Mañana su JWT, sacado
de la PC, puede leer y escribir caja, fiado y apartados desde cualquier parte mientras
viva el token. Se contiene así: (a) toda operación de dinero en funciones definer con la
validación adentro, nunca escrituras directas; (b) en una fase posterior, estrechar las
políticas más gruesas (p. ej. `cash_sessions` a
`cashier_id = auth.uid() or auth_role() in ('admin','gerente','super_admin')`); (c) bajar
la vida del access token. **Conviene aceptarlo a conciencia, no de pasada.**

**4. Índice único de turno abierto** (`0023`). Con Electron + iPad + web pueden coincidir
tres intentos de apertura. `pos_open_session` conserva el patrón de hoy: si ya hay turno
en esa caja se usa; si el insert choca con `23505`, se devuelve `ok`. Probar
explícitamente abrir las dos cajas a la vez.

**5. La cookie `turkana_register_id`.** La leen `app/pos/page.tsx`, `layout.tsx`,
`print-actions.ts` y `attendance-actions.ts`. En Electron la fuente de verdad pasa a
`userData/config.json`; en el iPad sigue siendo cookie + `localStorage`. `pos-client`
recibe el `registerId` por inyección, así que ningún componente vuelve a preguntar de
dónde viene. Si se reinstala Electron se pierde el archivo → aparece
`pos-register-picker.tsx`, que ya existe, y el cajero elige "Caja Principal".

**6. `revalidatePath()` y `router.refresh()` no existen en Electron.** 7 archivos de
actions y 5 componentes. Se reemplazan por un `invalidate(key)` en `pos-client` que las
pantallas escuchan. Si se olvida, se ve de inmediato en pruebas: pantallas que no se
actualizan tras cobrar.

**7. Idempotencia del outbox.** No es un riesgo nuevo: hoy dos vaciados solapados pueden
duplicar una venta. Lo cierra `pos_apply_sale` al meter el insert a `sync_queue` en la
transacción. Prueba obligatoria: dos llamadas en paralelo con el mismo `client_op_id` →
una sola orden.

**8. Cron de asistencia.** Si se borra la ruta antes de que `pg_cron` esté comprobado,
dejan de cerrarse las entradas abiertas y de enviarse el reporte, y nadie se enteraría
hasta la quincena. Una semana en paralelo comparando resultados.

**9. Webhook de Stripe.** Se queda en Vercel. Si algún día se mueve, **no registrar los
dos endpoints a la vez**: llama `decrement_stock` y `redeem_rewards`, así que un doble
procesamiento descontaría inventario dos veces.

**10. Actualizaciones de Electron.** `electron-updater` con feed en GitHub Releases. Sin
certificado, SmartScreen avisa en la primera instalación —molesto, pero una sola vez, y
las actualizaciones posteriores no lo disparan—. Un certificado OV hoy exige token
hardware o HSM: 200–500 USD al año. Recomendación: **arrancar sin firmar** y comprarlo si
el instalador se reparte a más equipos. Reglas: nunca actualizar con un turno abierto
(`cash_sessions.status='open'`), buscar actualizaciones al arrancar antes de abrir caja,
canal fijo, y conservar el instalador anterior en la PC para revertir.

**11. Si la PC se muere.** Tres capas, y hay que **practicarlas**, no sólo escribirlas:
(a) la caja del iPad sigue cobrando contra la misma base; (b) `/pos` en Vercel sigue
existiendo y cualquier navegador de la tienda lo abre — por eso no se borra nunca; (c) el
instalador en una USB más la nota con la IP de la impresora y el nombre de la caja. Lo
único que se pierde con la PC es el outbox local no sincronizado: mitigación, que el main
lo suba en cuanto hay red y que la interfaz muestre un contador rojo imposible de ignorar
mientras haya pendientes (el distintivo ya existe en `pos-bootstrap.tsx`).

**12. La caja del iPad es el eslabón débil.** Sin acceso TCP a la impresora depende de
`print_jobs`, y por tanto de que la PC esté encendida. Si el día que se usa el iPad la PC
no está prendida, no hay tickets. Va en el manual.

**13. Sobreventa entre mostrador y web.** El riesgo ya documentado en
`docs/lanzar-la-tienda.md` no cambia, pero `pos_apply_sale` lo mejora un poco: la
validación de stock y el `decrement_stock` quedan en la misma transacción, así que se
cierra la ventana dentro del POS. La carrera POS ↔ tienda en línea sigue y se resuelve con
`reserve_stock` en el checkout, que es otro proyecto.

---

## Verificación de punta a punta

**Automatizable, en una rama de Supabase, nunca en producción:**
1. **Brechas de RLS** (F0 y cada fase): el script que se autentica como cajero y recorre
   las consultas del POS.
2. **Idempotencia:** `pos_apply_sale` dos veces con el mismo `client_op_id`, en paralelo →
   una orden, un `cash_movement`, un decremento de stock.
3. **Atomicidad:** provocar `STOCK_INSUFICIENTE` en la tercera línea de un ticket de cinco
   con fiado → no debe quedar orden, ni renglones, ni cargo de crédito, ni stock
   descontado en las dos primeras líneas. **Esta prueba falla hoy**: es el criterio que
   demuestra el valor de F2.
4. **Turno único:** tres aperturas simultáneas en la misma caja → un solo turno abierto.
5. **Cuadre del corte:** comparar `loadSessionTotals()` (que no cambia) con lo que
   devuelve `pos_close_session`.
6. **Reconciliación diaria durante la transición:** por día, conteo y suma de `orders` por
   canal y por `device_id`, más suma de `cash_movements` por turno. Si F2 introdujo una
   fuga, aparece al día siguiente.

**Manual, en la tienda, con la red real:**
7. **Impresión:** 10 tickets de venta, 2 de retiro, 1 entrada, 1 precorte, 1 corte, 1 de
   apartado y 1 de abono. 42 columnas, logo, y **ningún diálogo**.
8. **Impresora apagada:** desconectarla y cobrar → debe caer al respaldo con un mensaje
   claro, nunca perder la venta.
9. **Sin internet:** desconectar el módem (no el cable de la impresora) 15 minutos, cobrar
   3 ventas, imprimir sus tickets, reconectar → las 3 órdenes existen exactamente una vez,
   en el turno correcto, y el contador de pendientes vuelve a cero.
10. **Dos cajas a la vez:** abrir turno en la PC y en el iPad, cobrar en las dos en el
    mismo minuto, cortar cada una → dos cortes independientes.
11. **Venta offline cuyo turno cerró:** cobrar sin red, cerrar el turno desde el iPad,
    reconectar → debe caer en el turno abierto de **la misma caja** y generar la
    notificación correspondiente (hay que conservar la lógica de `resolveSyncSession`
    dentro de `pos_apply_sale`).
12. **Checador:** entrada y salida con código + PIN; 5 intentos fallidos para verificar el
    bloqueo; y el doble toque que no debe cerrar la entrada recién abierta.

**Lo que se le pide al personal antes del corte.** Que cada cajera, en su propio turno y
con el POS web abierto como respaldo, confirme por escrito que en Electron pudo: cobrar en
efectivo; cobrar con tarjeta dividiendo el pago; aplicar un descuento con autorización;
cobrar con Rewards; hacer un apartado y recibir un abono; dar fiado y cobrar un abono;
hacer una devolución y un cambio; dar de alta un cliente y buscarlo; hacer un retiro, una
entrada y un precorte; cerrar su corte con el efectivo cuadrando; imprimir todo lo anterior
sin diálogos; y checar entrada y salida. **Tres turnos consecutivos sin usar el respaldo =
aprobado.** Si alguien tuvo que abrir el POS web, se investiga antes de reintentar.

---

## Dos costos que conviene mirar de frente

**1. El admin en Electron es la mitad del proyecto (F6: 5–8 días) y es lo que menos
ahorra.** El gasto lo producen el POS y sus `router.refresh()`; el admin se abre unas
horas al día. Si ese mismo admin se dejara en Vercel convertido a cliente puro —o sea, F3
aplicado al admin— el ahorro sería casi el mismo por 2–3 días en vez de 5–8, y se
conservaría algo que con Electron se pierde: **ver el negocio desde el celular o desde
casa.** Reportes, pedidos en línea, inventario y asistencia quedan atados a estar frente a
esa PC. Si esa pérdida es aceptable, adelante; si no, F6 es la fase que yo pospondría. No
hay que decidirlo hoy: F6 va después de F5 y se puede cambiar de opinión ahí.

**2. Distribuir una app de escritorio es trabajo recurrente.** Cada corrección se vuelve
un release, con SmartScreen y un camino para revertir. Hoy un `git push` corrige el POS de
toda la tienda en dos minutos.
