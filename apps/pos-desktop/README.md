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
2. Con un token de GitHub con permiso sobre el repo en `GH_TOKEN`:
   `npm run release -w apps/pos-desktop`. Sube el instalador y `latest.yml` a un
   release de GitHub. **El repo es público: el release también.**
3. Las cajas lo revisan al abrir y cada 4 horas; se instala al cerrar la app.

## Lo que todavía no está (F5)

- Firma de código (quita el aviso de SmartScreen).
- Fuentes de la marca empaquetadas (usa las del sistema).
- Quitar el agente de impresión de la PC una vez que la app lo reemplace (F8).
