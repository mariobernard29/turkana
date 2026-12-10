// La impresora térmica, directo por TCP al puerto 9100 de la red de la tienda.
//
// Es el mismo código del agente de impresión (tools/print-agent/agent.mjs),
// ahora dentro de la app: instantáneo y funciona sin internet, porque la
// impresora está en la red local. Los bytes ya son ESC/POS; el driver de
// Windows no interviene.
//
// La POS895 acepta UNA conexión a la vez. Mientras el agente era el único que le
// hablaba, eso no importaba; ahora que puede haber dos emisores (esta app y el
// agente, que sigue drenando la cola del iPad), aquí se serializa con una cola
// en memoria.
import { createConnection } from "node:net";
import { once } from "node:events";

const SOCKET_TIMEOUT_MS = 4_000;
const PROBE_TIMEOUT_MS = 300;
const CHUNK = 4096;

let turno: Promise<unknown> = Promise.resolve();
function enFila<T>(tarea: () => Promise<T>): Promise<T> {
  const r = turno.then(tarea, tarea);
  turno = r.catch(() => {});
  return r;
}

function enviarYa(host: string, port: number, bytes: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    let listo = false;
    const fallar = (e: unknown) => {
      if (listo) return;
      listo = true;
      socket.destroy();
      reject(e instanceof Error ? e : new Error(String(e)));
    };
    socket.setTimeout(SOCKET_TIMEOUT_MS, () => fallar(new Error("la impresora no contestó a tiempo")));
    socket.on("error", fallar);
    socket.on("close", () => { if (!listo) { listo = true; resolve(); } });
    socket.on("connect", async () => {
      try {
        for (let i = 0; i < bytes.length; i += CHUNK) {
          if (!socket.write(bytes.subarray(i, i + CHUNK))) await once(socket, "drain");
        }
        socket.end();
      } catch (e) {
        fallar(e);
      }
    });
  });
}

export function imprimir(host: string, port: number, bytes: Buffer): Promise<void> {
  return enFila(() => enviarYa(host, port, bytes));
}

// ¿Está encendida y en la red? Abrir y cerrar la conexión, sin mandar nada.
export function probar(host: string, port: number): Promise<boolean> {
  return enFila(() => new Promise<boolean>((resolve) => {
    const socket = createConnection({ host, port });
    const fin = (ok: boolean) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(PROBE_TIMEOUT_MS, () => fin(false));
    socket.on("error", () => fin(false));
    socket.on("connect", () => fin(true));
  }));
}
