// Lo que la app guarda en disco, en la carpeta de datos del usuario de Windows.
//
// · session.enc — la sesión de Supabase (incluye el refresh token), cifrada con
//   safeStorage: DPAPI de Windows, ligada a la cuenta con la que se entra a la
//   PC. Copiar el archivo a otra máquina no sirve de nada.
// · config.json — qué caja es este equipo (reemplaza la cookie
//   turkana_register_id de la web). No es secreto.
//
// La sesión se guarda en disco para que la app abra sin internet y siga
// cobrando a la cola: NO hay que convertir esto en "iniciar sesión cada vez que
// se abre", porque eso rompería el modo sin conexión.
import { app, safeStorage } from "electron";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";

const ruta = (nombre: string) => join(app.getPath("userData"), nombre);

// Escritura atómica: un apagón a media escritura no debe dejar el archivo roto.
function escribir(nombre: string, datos: string | Buffer) {
  const tmp = ruta(nombre + ".tmp");
  writeFileSync(tmp, datos);
  renameSync(tmp, ruta(nombre));
}

// ── Sesión ──────────────────────────────────────────────────────────────────
// Con la API asíncrona de safeStorage: la síncrona está en desuso y no sigue la
// rotación de llave de Electron 45 (con ella una sesión guardada dejó de poder
// leerse entre un arranque y otro). Si al leer pide re-cifrar, se re-guarda.
let sesion: Promise<Record<string, string>> | null = null;
let escritura: Promise<void> = Promise.resolve();

function cargarSesion(): Promise<Record<string, string>> {
  sesion ??= (async () => {
    const f = ruta("session.enc");
    if (!existsSync(f) || !(await safeStorage.isAsyncEncryptionAvailable())) return {};
    try {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(readFileSync(f));
      const datos = JSON.parse(result) as Record<string, string>;
      if (shouldReEncrypt) void guardarSesion(datos);
      return datos;
    } catch (e) {
      // Se aparta, no se borra, por si hay que averiguar qué pasó. La cajera
      // sólo tiene que volver a entrar.
      console.warn("[almacen] no se pudo leer la sesión guardada; se pedirá entrar de nuevo:", e);
      try { renameSync(f, ruta("session.enc.ilegible")); } catch { /* ya no está */ }
      return {};
    }
  })();
  return sesion;
}

// Una escritura a la vez y en orden: dos cambios seguidos de la sesión (renovar
// el token y guardar el usuario) no deben pisarse al revés.
function guardarSesion(datos: Record<string, string>): Promise<void> {
  escritura = escritura.then(async () => {
    // Sin cifrado disponible, la sesión vive sólo en memoria: nunca en claro en disco.
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return;
    escribir("session.enc", await safeStorage.encryptStringAsync(JSON.stringify(datos)));
  }).catch((e) => console.warn("[almacen] no se pudo guardar la sesión:", e));
  return escritura;
}

export const almacenSesion = {
  get: async (k: string): Promise<string | null> => (await cargarSesion())[k] ?? null,
  set: async (k: string, v: string) => { const d = await cargarSesion(); d[k] = v; await guardarSesion(d); },
  remove: async (k: string) => { const d = await cargarSesion(); delete d[k]; await guardarSesion(d); },
};

// ── Configuración del equipo ────────────────────────────────────────────────
export type Config = { registerId: string | null; deviceId: string | null; autoarranqueConfigurado?: boolean };

let config: Config | null = null;

export function leerConfig(): Config {
  if (config) return config;
  config = { registerId: null, deviceId: null };
  try {
    if (existsSync(ruta("config.json"))) config = { ...config, ...JSON.parse(readFileSync(ruta("config.json"), "utf-8")) };
  } catch (e) {
    console.warn("[almacen] config.json ilegible, se empieza de cero:", e);
  }
  return config!;
}

export function cambiarConfig(cambios: Partial<Config>): Config {
  config = { ...leerConfig(), ...cambios };
  escribir("config.json", JSON.stringify(config, null, 2));
  return config;
}
