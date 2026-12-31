// Publica una versión nueva de Turkana POS. Cada computadora con la app la
// recibe sola (ver electron/actualizaciones.ts). Es el mismo esquema que
// Vanguard CRM (scripts/release.ps1):
//
//   1. El permiso para subir a GitHub sale de la sesión de GitHub CLI
//      (`gh auth login`, una sola vez en esta computadora). No hay que pegar
//      ningún token. Si la terminal ya trae GH_TOKEN, se usa ése.
//   2. La versión se crea como BORRADOR antes de compilar. Las apps instaladas
//      no ven los borradores, así que nunca encuentran una versión a medio
//      subir (la 0.1.3 estuvo unos minutos publicada y sin archivos).
//      Además evita el choque de electron-builder al crearla dos veces (422).
//   3. Se compila y electron-builder sube el instalador, el .blockmap y el
//      latest.yml al borrador.
//   4. Sólo si están los tres, se publica como la más reciente. Desde ese
//      momento las tiendas la descargan solas.
//
// Antes: subir "version" en package.json (0.1.3 → 0.1.4). Si esa versión ya está
// publicada, se detiene sin tocar nada.
//
// El token nunca se imprime.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const destino = pkg.build.publish.find((p) => p.provider === "github");
const version = pkg.version;
const tag = `v${version}`;
const ARCHIVOS = [`Turkana-POS-Setup-${version}.exe`, `Turkana-POS-Setup-${version}.exe.blockmap`, "latest.yml"];

function tokenDeGh() {
  const candidatos = ["gh", "C:\\Program Files\\GitHub CLI\\gh.exe"];
  for (const gh of candidatos) {
    if (gh.includes("\\") && !existsSync(gh)) continue;
    try {
      return execFileSync(gh, ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { /* siguiente */ }
  }
  return "";
}

const token = process.env.GH_TOKEN || tokenDeGh();
const api = `https://api.github.com/repos/${destino.owner}/${destino.repo}`;
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "turkana-pos-release",
};

async function gh(ruta, init = {}) {
  const r = await fetch(`${api}${ruta}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
  const cuerpo = r.status === 204 ? null : await r.json().catch(() => null);
  return { ok: r.ok, status: r.status, cuerpo };
}

// Los borradores no aparecen en /releases/tags/…: hay que buscarlos en la lista.
async function buscarVersion() {
  const r = await gh("/releases?per_page=30");
  if (!r.ok) throw new Error(`GitHub contestó ${r.status} al listar las versiones${r.status === 401 ? " (la sesión de gh venció: corre «gh auth login»)" : ""}.`);
  return r.cuerpo.find((x) => x.tag_name === tag) ?? null;
}

function correr(titulo, comando, args) {
  console.log(`\n── ${titulo}`);
  const r = spawnSync(comando, args, { stdio: "inherit", shell: process.platform === "win32", env: { ...process.env, GH_TOKEN: token } });
  if (r.status !== 0) throw new Error(`Falló: ${titulo}.`);
}

async function publicar() {
  if (!token) {
    throw new Error("No hay sesión de GitHub en esta computadora. Corre una vez «gh auth login» y vuelve a intentar.");
  }

  let rel = await buscarVersion();
  if (rel && !rel.draft) {
    throw new Error(`La versión ${tag} ya está publicada. Sube "version" en apps/pos-desktop/package.json y vuelve a correr.`);
  }
  if (!rel) {
    const r = await gh("/releases", {
      method: "POST",
      body: JSON.stringify({ tag_name: tag, target_commitish: "pos-escritorio", name: version, draft: true, prerelease: false }),
    });
    if (!r.ok) throw new Error(`No se pudo crear el borrador ${tag} (${r.status}): ${JSON.stringify(r.cuerpo)}`);
    rel = r.cuerpo;
    console.log(`Borrador ${tag} creado en GitHub (las tiendas todavía no lo ven).`);
  } else {
    console.log(`Se reutiliza el borrador ${tag} que ya existía.`);
    // Lo que se haya subido a medias en un intento anterior se borra, para que
    // electron-builder suba los archivos de esta compilación.
    for (const a of rel.assets ?? []) await gh(`/releases/assets/${a.id}`, { method: "DELETE" });
  }

  correr("Compilando el proceso principal", "node", ["build-electron.mjs"]);
  correr("Compilando la pantalla", "npx", ["vite", "build"]);
  correr("Armando el instalador y subiéndolo al borrador", "npx", ["electron-builder", "--win", "--publish", "always"]);

  const subida = await gh(`/releases/${rel.id}`);
  const nombres = new Set((subida.cuerpo?.assets ?? []).filter((a) => a.state === "uploaded").map((a) => a.name));
  const faltan = ARCHIVOS.filter((n) => !nombres.has(n));
  if (faltan.length) {
    throw new Error(`No se subió todo al borrador (faltan: ${faltan.join(", ")}). No se publicó nada; vuelve a correr el comando.`);
  }

  const p = await gh(`/releases/${rel.id}`, { method: "PATCH", body: JSON.stringify({ draft: false, make_latest: "true", name: version }) });
  if (!p.ok) throw new Error(`Se subió todo pero no se pudo publicar (${p.status}): ${JSON.stringify(p.cuerpo)}`);
  console.log(`\nVersión ${version} publicada: ${p.cuerpo.html_url}`);
  console.log("Las computadoras con la app la descargan solas y la instalan al prender la PC o de noche.");
}

// exitCode y no process.exit(): en Windows, salir de golpe con un fetch recién
// cerrado hace tronar a Node (UV_HANDLE_CLOSING).
try {
  await publicar();
} catch (e) {
  console.error(`\n${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
}
