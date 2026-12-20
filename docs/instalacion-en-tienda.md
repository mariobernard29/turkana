# Dejar el sistema instalado en la tienda

Guía para el día que se monta todo en Los Mochis: la computadora del mostrador,
el iPad y la impresora. Al final, el personal no tiene que abrir una terminal ni
escribir un comando nunca.

**Diciembre 2026:** la computadora del mostrador pasa a usar la aplicación de
escritorio **Turkana POS** y el iPad la caja **`/caja`**, que no gastan servidor
de Vercel. Mientras el personal las aprueba, el POS del navegador (`/pos`) y el
agente de impresión siguen instalados como respaldo: todo convive contra la
misma base. Plan completo en `docs/separacion-pos-escritorio.md`.

Orden importa: el paso 1 es requisito de todo lo demás.

---

## 1. Publicar el sistema en internet

**Ya está hecho**: la tienda en línea corre en Vercel. Esto queda como
referencia por si hay que volver a montar el proyecto.

El código está en GitHub (`mariobernard29/turkana`, rama `main`).

1. Entra a [vercel.com](https://vercel.com) con la cuenta de Turkana y crea un
   proyecto nuevo importando ese repositorio.
2. **Root Directory: `apps/web`.** El repositorio es un monorepo (la raíz tiene
   los *workspaces* y `packages/core`); el cambio de configuración pendiente
   está en la fase F1 de `docs/separacion-pos-escritorio.md`.
3. Copia las variables de entorno desde tu `.env.local`:

   | Variable | Nota |
   |---|---|
   | `NEXT_PUBLIC_SUPABASE_URL` | igual que en desarrollo |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | igual |
   | `SUPABASE_SERVICE_ROLE_KEY` | **secreta**, sólo en Vercel |
   | `NEXT_PUBLIC_SITE_URL` | aquí sí cambia: `https://turkanajewerly.com` |
   | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | |
   | `STRIPE_SECRET_KEY` | **secreta** |
   | `STRIPE_WEBHOOK_SECRET` | el del endpoint de producción |
   | `RESEND_API_KEY` | **secreta** |
   | `EMAIL_FROM` | `contacto@turkanajewerly.com` |
   | `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | |

4. Apunta el dominio: en Vercel agrega `turkanajewerly.com`, y en Hostinger
   cambia los registros DNS a los que te indique Vercel. Quita la página
   estacionada. Tarda desde minutos hasta unas horas en propagar.
5. En Supabase → Authentication → URL Configuration, pon la **Site URL** en
   `https://turkanajewerly.com` y agrega a *Redirect URLs*:
   `https://turkanajewerly.com/auth/confirm` y
   `https://turkanajewerly.com/actualizar-contrasena`. Sin esto, recuperar
   contraseña y confirmar cuenta de Rewards se rompen.

Comprueba que `https://turkanajewerly.com/pos` y `https://turkanajewerly.com/caja`
te manden a la pantalla de entrada del personal antes de seguir.

> Cobros en línea con tarjeta (claves *live* de Stripe y webhook de producción)
> es una lista aparte: ver `STRIPE_SETUP.md`. El punto de venta de la tienda no
> los necesita.

---

## 2. La impresora

1. Enciéndela y conéctala por cable de red al mismo switch/router que la
   computadora del mostrador.
2. Dale **IP fija**, o mejor, una reserva de DHCP en el router para su dirección
   MAC. Con IP suelta, el día que el router se la cambie deja de imprimir.
3. Anota esa IP. Hoy es `192.168.100.27`.

---

## 3. La computadora del mostrador

### 3.1 La aplicación Turkana POS

Es el punto de venta, el panel de administración y la asistencia en un solo
programa, y además saca los tickets: los suyos directo a la impresora por la red
de la tienda (aun sin internet), y los del iPad desde la cola.

1. Copia el instalador `Turkana POS Setup <versión>.exe` a la computadora (USB o
   descargado del *release* de GitHub). Se genera con
   `npm run dist -w apps/pos-desktop`; ya trae dentro la dirección de Supabase y
   la llave pública, no hay nada que configurar.
2. Doble clic. La primera vez Windows SmartScreen avisa que el programa no es
   conocido (no está firmado todavía): **Más información → Ejecutar de todas
   formas**. Pasa una sola vez; las actualizaciones no lo vuelven a pedir.
3. Se instala para el usuario de Windows, sin pedir administrador, y deja el
   ícono **Turkana POS** en el escritorio.
4. Ábrelo y entra con un número de empleado.
5. Sale **¿Cuál caja es este equipo?** → **Caja Principal**. Se pregunta una
   sola vez.
6. La impresora: la aplicación toma su IP de **Admin → Ajustes → Impresoras**
   (la misma que usa el agente). En la barra de impresión, debajo del
   encabezado, debe decir el nombre de la impresora y **lista**. Toca **Página
   de prueba**.

Lo que hace sola, sin que nadie la toque:

- **Arranca al prender la computadora**, escondida junto al reloj (bandeja de
  Windows). Se puede apagar desde el menú de su logo → *Abrir al encender la PC*.
- **No se cierra con la X**: se esconde en la bandeja y sigue imprimiendo los
  tickets del iPad. Sólo **Salir** del menú de la bandeja la cierra.
- **Se actualiza sola** desde los *releases* de GitHub: revisa al abrir y cada
  4 horas, y la versión nueva se instala al cerrar, nunca a media venta.
- **Guarda las ventas sin internet en la computadora** (no en el navegador) y
  las sube solas al volver la conexión.

Sus datos (sesión cifrada con la cuenta de Windows, caja elegida, ventas en
cola) viven en `%APPDATA%\Turkana POS`. **No borres esa carpeta**: puede tener
ventas que todavía no subieron.

### 3.2 El agente de impresión (respaldo, mientras se aprueba la app)

La aplicación ya hace su trabajo —imprimir los tickets del iPad y de `/pos`—, así
que en una computadora nueva **no hace falta**. Donde ya está instalado se deja
mientras el personal aprueba la aplicación: los dos pueden estar prendidos a la
vez sin imprimir doble (cada ticket lo toma uno solo). Se quita del arranque de
Windows al cerrar la transición (fase F8), dejándolo instalado como botón de
emergencia.

Para instalarlo de cero, por si hiciera falta:

1. Instala **Node.js** desde [nodejs.org](https://nodejs.org) (versión 20 o más).
2. Copia la carpeta `tools/print-agent` a la computadora, por ejemplo a
   `C:\Turkana\print-agent`. Sirve una USB; no hace falta git.

   *Truco:* si copias la carpeta **después** de haber corrido `npm install` en
   tu máquina, se lleva `node_modules` dentro y la computadora de la tienda no
   necesita descargar nada.

3. Deja ahí el archivo `.env` con los mismos valores que ya funcionan
   (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `AGENT_EMAIL`, `AGENT_PASSWORD`,
   `PRINTER_ID`, `PRINTER_HOST`, `PRINTER_PORT`). Es el mismo para las dos
   máquinas: misma impresora, mismo usuario.
4. Abre PowerShell en esa carpeta y prueba:

   ```powershell
   npm run prueba
   ```

   Debe salir la página que dice "Prueba de impresion". Si no sale, el problema
   es de red o de IP, no del sistema — ver `tools/print-agent/README.md`.

5. Déjalo permanente: **doble clic en `INSTALAR.cmd`**.

   Ese archivo existe justo para esto. Una máquina recién puesta se topa con
   dos muros —la política de scripts de PowerShell, y la marca de "vino de
   internet" que Windows le pone a todo lo que llega en una USB o un ZIP, la
   que hace que diga que el script no está firmado— y los resuelve los dos
   solo.

Al terminar, el agente **arranca solo al prender la computadora**, y en el
escritorio queda el ícono **"Impresora Turkana"**: si alguien cierra su ventana
por error, doble clic y vuelve a andar.

### 3.3 El POS del navegador (respaldo)

Si ya está instalado como aplicación de Edge o Chrome, **déjalo**: es el
respaldo si la aplicación de escritorio falla. Usa la misma caja (Caja
Principal), así que nunca hay que cobrar en los dos a la vez. Para instalarlo
de cero:

1. Abre `https://turkanajewerly.com/pos` en Edge o Chrome.
2. Menú `…` → **Aplicaciones → Instalar este sitio como una aplicación**.
   Ponle *Turkana POS*.
3. Marca "Anclar a la barra de tareas" y "Crear acceso directo en el
   escritorio". Toma solo el logo de Turkana como ícono.

Queda una ventana limpia, sin barra de direcciones, que abre directo en el POS.

### 3.4 Primer arranque

1. Abre Turkana POS y entra con el número de empleado.
2. Elige **Caja Principal** si no lo hiciste en 3.1.
3. Comprueba: la barra de impresión dice **lista**, y la pastilla de la
   impresora del encabezado está en **verde**.
4. Abre la caja con su fondo inicial, cobra algo de prueba y confirma que el
   ticket sale solo. Cancela esa venta desde **Admin → Ventas** si no era real
   (sólo administradores).

---

## 4. El iPad

1. Abre `https://turkanajewerly.com/caja` en **Safari**. Si el iPad ya tenía un
   ícono que abre `/pos`, bórralo de la pantalla de inicio: el nuevo lo
   reemplaza. (`/pos` sigue funcionando como respaldo desde Safari.)
2. Botón de compartir → **Añadir a pantalla de inicio**. Ponle *Turkana POS*.
   Queda con el logo, a pantalla completa y con el modo sin conexión activo
   (eso último sólo funciona desde el ícono de la pantalla de inicio, no desde
   la pestaña de Safari).
3. Entra con el número de empleado del cajero que lo vaya a usar.
4. En **¿Cuál caja es este equipo?** elige **Caja iPad**. Nunca la misma que la
   computadora: compartirían fondo y corte.
5. Cobra algo de prueba: el ticket sale en la impresora del mostrador. Es lo
   normal, hay una sola impresora.
6. Ábrelo una vez con internet desde el ícono: así queda guardado para abrir
   sin conexión.

No hace falta instalar nada en el iPad. Sólo necesita que la computadora del
mostrador esté encendida, con la aplicación Turkana POS abierta o en la bandeja,
para que salgan sus tickets.

`/caja` no ejecuta nada en Vercel: el iPad habla directo con Supabase con la
sesión de la cajera. Por eso no cuesta servidor aunque esté abierta todo el día.

---

## 5. Lo que hay que explicarle al personal

Todo lo demás ya está en `docs/manual-de-uso.md`. Para el día de la entrega,
tres cosas:

- **Cada equipo tiene su caja.** Dos fondos, dos cortes, dos correos. El dinero
  de uno nunca se mezcla con el del otro.
- **El ticket sale solo.** Si aparece la ventana de impresión del navegador es
  que algo pasa con la impresora — no está roto, es el respaldo.
- **La aplicación vive junto al reloj.** Cerrar la ventana no la apaga y no
  hay que apagarla: es la que imprime los tickets del iPad. Si alguien eligió
  **Salir**, se vuelve a abrir con el ícono **Turkana POS** del escritorio.
- **Sin internet sólo se vende.** Lo demás del menú aparece apagado con
  *necesita internet* y vuelve solo.

---

## 6. Comprobación final

- [ ] La aplicación Turkana POS abre en la computadora y `/caja` desde el ícono
      del iPad.
- [ ] `https://turkanajewerly.com/pos` sigue abriendo como respaldo.
- [ ] Los dos equipos tienen su caja elegida y distinta.
- [ ] Se pueden abrir los **dos turnos a la vez**, cada uno con su fondo.
- [ ] Pastilla de impresora en verde en los dos.
- [ ] Una venta desde cada equipo imprime su ticket sin ventana de impresión.
- [ ] Un corte de prueba imprime y llega su correo.
- [ ] Se reinicia la computadora y la aplicación vuelve sola a la bandeja
      (y la pastilla del iPad en verde sin que nadie toque nada).
- [ ] Con la ventana de la aplicación cerrada (en la bandeja), una venta del
      iPad sigue imprimiendo.
- [ ] Desconectando el internet de la computadora: se cobra una venta, el
      ticket sale, y al reconectar la venta aparece una sola vez en **Ventas**.
