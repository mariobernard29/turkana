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
la app. `TURKANA_CAPTURA=foto.png` toma una foto de la ventana al cargar y la
cierra (para revisar la interfaz sin estar frente a la pantalla).

## Cómo está repartido

- `electron/main.ts` — ventana, una sola instancia, y el puente con la ventana.
- `electron/almacen.ts` — la sesión cifrada con DPAPI (`session.enc`) y qué caja
  es el equipo (`config.json`), en la carpeta de datos del usuario.
- `electron/impresora.ts` — ESC/POS directo al 9100, con una sola conexión a la
  vez. La IP sale de la tabla `printers`.
- `electron/preload.ts` — lo único que la ventana puede pedir: `window.turkana`.
- `renderer/plataforma.tsx` — lo que Electron le pone a `pos-ui` (la pareja de
  `apps/web/lib/pos-plataforma.tsx`).
- `renderer/app.tsx` — entrar → elegir caja → abrir turno → cobrar.

## Impresión

1. Directo por TCP a la impresora de la caja.
2. Si no contesta, a la cola `print_jobs` (el agente o el iPad la drenan).
3. Si tampoco, el ticket HTML sale **sin diálogo** por la impresora
   predeterminada de Windows; sólo si no hay ninguna se muestra el diálogo.

## Lo que todavía no está (F5)

- Ventas sin conexión en SQLite del proceso principal: por ahora se usa la
  misma cola de IndexedDB que la web, que en Electron funciona igual.
- Abrir sin internet con el catálogo de ayer (la carga inicial necesita red).
- El worker de la cola de impresión dentro de la app (sigue el agente).
- Instalador (electron-builder) y actualizaciones automáticas.
- Fuentes de la marca empaquetadas (usa las del sistema).
