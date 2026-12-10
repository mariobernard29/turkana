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
let sesion: Record<string, string> | null = null;

function cargarSesion(): Record<string, string> {
  if (sesion) return sesion;
  sesion = {};
  const f = ruta("session.enc");
  if (existsSync(f) && safeStorage.isEncryptionAvailable()) {
    try {
      sesion = JSON.parse(safeStorage.decryptString(readFileSync(f)));
    } catch (e) {
      console.warn("[almacen] no se pudo leer la sesión guardada; se pedirá entrar de nuevo:", e);
      sesion = {};
    }
  }
  return sesion!;
}

function guardarSesion() {
  // Sin cifrado disponible, la sesión vive sólo en memoria: nunca en claro en disco.
  if (!safeStorage.isEncryptionAvailable()) return;
  escribir("session.enc", safeStorage.encryptString(JSON.stringify(sesion ?? {})));
}

export const almacenSesion = {
  get: (k: string): string | null => cargarSesion()[k] ?? null,
  set: (k: string, v: string) => { cargarSesion()[k] = v; guardarSesion(); },
  remove: (k: string) => { delete cargarSesion()[k]; guardarSesion(); },
};

// ── Configuración del equipo ────────────────────────────────────────────────
export type Config = { registerId: string | null; deviceId: string | null };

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
