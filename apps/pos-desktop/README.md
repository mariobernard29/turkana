# Turkana POS (escritorio)

El punto de venta para la PC del mostrador, en Electron. Usa los mismos
componentes que el POS web (`packages/pos-ui`) y la misma lógica
(`packages/core/pos-client`), con la sesión de la cajera: la llave de servicio
no existe aquí.

## Correr

```
cp .env.example .env      # URL y llave pública de Supabase
npm run dev -w apps/pos-desktop
```

`npm run dev` compila el proceso principal (esbuild), la ventana (Vite) y abre
la app. Para desarrollo:

- `TURKANA_DATOS=carpeta` usa otra carpeta de datos (sesión, caja, cola), para
  probar sin tocar la de la instalación de verdad.
- `TURKANA_CAPTURA=foto.png` toma una foto de la ventana al cargar y la cierra
  (para revisar la interfaz sin estar frente a la pantalla).

## Cómo está repartido

- `electron/main.ts` — ventana, una sola instancia, y el puente con la ventana.
- `electron/almacen.ts` — la sesión cifrada con DPAPI (`session.enc`) y qué caja
  es el equipo (`config.json`), en la carpeta de datos del usuario.
- `electron/local.ts` — SQLite (`node:sqlite`, sin módulos nativos) en
  `turkana.db`: la cola de ventas sin conexión y lo último que se cargó.
- `electron/impresora.ts` — ESC/POS directo al 9100, con una sola conexión a la
  vez. La IP sale de la tabla `printers`.
- `electron/actualizaciones.ts` — baja versiones nuevas de los releases de
  GitHub y las instala al cerrar la app, nunca a media venta.
- `electron/preload.ts` — lo único que la ventana puede pedir: `window.turkana`.
- `renderer/plataforma.tsx` — lo que Electron le pone a `pos-ui` (la pareja de
  `apps/web/lib/pos-plataforma.tsx`).
- `renderer/app.tsx` — entrar → elegir caja → abrir turno → cobrar.
- `renderer/cola-impresion.ts` — vacía `print_jobs` (los tickets del iPad y la
  web) y late en `printers.last_seen_at`: lo que hacía `tools/print-agent`.

## Impresión

1. Directo por TCP a la impresora de la caja.
2. Si no contesta, a la cola `print_jobs`, que la propia app vuelve a intentar
   (o el agente, si sigue instalado: pueden convivir, el reclamo es atómico).
3. Si tampoco, el ticket HTML sale **sin diálogo** por la impresora
   predeterminada de Windows; sólo si no hay ninguna se muestra el diálogo.

## Sin internet

- Las ventas sin conexión van a `turkana.db`, no a IndexedDB: sobreviven a
  cerrar la app y a que alguien limpie datos del navegador. Una venta que no esté
  confirmada no se borra nunca; las confirmadas se limpian al mes.
- Cada vez que carga la caja guarda una copia (turno, catálogo, existencias). Si
  la app abre sin internet, trabaja con esa copia y lo dice en una franja arriba.
- Si el token venció sin red, no saca a la cajera: sigue con la sesión guardada y
  la renueva al volver la conexión.
- Al volver la conexión la cola se vacía sola, con el mismo `client_op_id`: una
  venta no se cobra dos veces aunque se reintente.

## Instalador y actualizaciones

```
npm run dist -w apps/pos-desktop      # release/Turkana POS Setup <versión>.exe
```

El `.env` se queda dentro del instalador (sólo trae la URL y la llave pública).
El instalador no está firmado: la primera vez Windows SmartScreen avisa ("Más
información" → "Ejecutar de todas formas"). Se instala para el usuario de
Windows, sin pedir administrador, con acceso directo en el escritorio.

Para publicar una versión que las cajas instaladas bajen solas:

1. Subir `version` en `package.json` (las cajas sólo bajan una versión mayor).
2. `npm run release -w turkana-pos-desktop` (`publicar.mjs`). No pide token: usa
   la sesión de GitHub CLI de esta computadora (`gh auth login`, una sola vez),
   como Vanguard CRM. Crea la versión como borrador, compila, sube el instalador,
   el `.blockmap` y `latest.yml`, y sólo con los tres la publica como la más
   reciente. **El repo es público: el release también.**
3. Cada caja busca versiones nuevas al arrancar y cada 30 minutos, la descarga
   en segundo plano y la instala sola al prender la PC (arranque escondido, los
   primeros 20 minutos) o de noche (10 p.m.–8 a.m., hora de la tienda). También
   hay «Actualizar ahora» en el aviso de arriba y en Ajustes → Actualizaciones.
   Lo que pasa queda en `actualizaciones.log`, en la carpeta de datos de la app.

## Barra de impresión

Debajo del encabezado, siempre a la mano: el estado de la impresora (le
pregunta a ella), reimprimir el último ticket (cualquier documento, tal cual
salió), reimprimir una venta por folio (`TK-000123` o sólo `123`), página de
prueba, y la cola de los tickets del iPad y la web con "reintentar" para los
fallidos. La IP de la impresora se guarda en la base local: sin internet sigue
imprimiendo directo por la red de la tienda.

## El agente de impresión, dentro de la app

La app hace lo del agente (`renderer/cola-impresion.ts`) y no se cierra al
cerrar la ventana: se esconde en la bandeja de Windows y sigue imprimiendo los
tickets del iPad. Sólo "Salir" del menú de la bandeja la cierra. Instalada, abre
sola al encender la PC (escondida en la bandeja); se quita desde ese mismo menú.
La cola se vacía mientras haya una sesión abierta y la caja elegida.

## Admin

`renderer/admin/`: las mismas rutas que la web (`/admin/…`). Las pantallas son
**los mismos componentes del admin web** (`apps/web/components/admin`), sin
copiarlos: `vite.config.mts` y `tsconfig.json` redirigen sus imports.

- `@/app/…/actions` (server actions en la web) → `renderer/acciones/…`: las
  mismas funciones, llamando a la lógica de `@turkana/core/admin-*` con la
  sesión de quien entró. La RLS decide (escribir el catálogo pide
  `inventario.ajustar`).
- `next/link`, `next/image`, `next/navigation` → `renderer/shims/`.
- `@/lib/supabase/client` → el cliente de la app; `@/…` → `apps/web/…`.

Para pasar otra sección: mover lo que hace su server action y su página a
`packages/core/src/admin-<sección>.ts` (recibe `ctx`), dejar la server action
como envoltura, escribir su pareja en `renderer/acciones/` y una pantalla que
cargue los datos y pinte el componente web.

Ya están: dashboard, ventas (lista, detalle, reimprimir), productos (lista,
filtros, categorías, alta y edición con fotos, publicar en la tienda) e
inventario (entradas, salidas y ajustes), clientes (lista, ficha, apartados y
créditos). Cancelar un apartado desde la app usa `pos_layaway_cancel`
(migración 0044, ya aplicada).
Perforaciones (lista, ficha, alta, seguimiento por WhatsApp) y Rewards (crear,
pausar y borrar cupones) también. Lo que manda correo (seguimiento de una
perforación, cupón a los miembros) sigue en la web: la llave de Resend no sale
del servidor.
Reportes completos: indicadores, piezas vendidas, cortes (con "Imprimir corte")
y monitor de movimientos. Los PDF se arman en la app misma con pdf-lib.

Ajustes: cajas, impresoras (con página de prueba y la cola), parámetros del
negocio y contenido de inicio. Sólo para administradores, como en la web. Guardar
el negocio y el contenido usa la migración 0045 (ya aplicada).
Usuarios y permisos también, por la Edge Function `staff-admin` (la llave de
servicio no baja a la PC). El correo de prueba y la ayuda se abren en el navegador.

Asistencia y nómina (sólo super admin): resumen, reportes con correcciones,
nómina, personal y horarios, y ajustes, por la Edge Function `attendance-admin`
(las tablas de asistencia no tienen políticas). El PDF se arma en la app; el
reporte por correo se manda desde la web.

Los shims de `@/components/pos`, `@/lib/print-direct` y `@/lib/pos-plataforma`
existen porque en la web esos módulos configuran el POS con lo de Next: si un
componente del admin los importara tal cual, pisaría la configuración de la app.

Ventas: cancelar una venta y corregir sus formas de pago (sólo administradores)
usan las funciones de la base de la migración 0046, las mismas que la web.
Cambiar el estado de un pedido en línea y mandar correos o guías al cliente se
abren en el navegador (`VITE_SITIO_WEB`).

Excel del catálogo: exportar e importar corren en la app con la versión de
navegador de ExcelJS (`core/admin-excel.ts`). Desde la app la carga no se anota
en la bitácora (`audit_logs`), porque la RLS no deja escribirla al personal.

## Pruebas con sesión

Hay un usuario de prueba (rol gerente); sus datos están en
`docs/privado/usuario-prueba.md`, fuera de git. Para capturas ya adentro, se
siembra su sesión en una carpeta `TURKANA_DATOS` aparte, y
`TURKANA_CAPTURA_JS="window.__navegar('/admin/ventas')"` cambia de pantalla
antes de la foto.

## Lo que todavía no está

- Firma de código (quita el aviso de SmartScreen).
- Quitar el agente de impresión de la PC una vez que la app lo reemplace (F8).
