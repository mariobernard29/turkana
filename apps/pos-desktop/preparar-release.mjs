// Crea en GitHub la versión (release) de este número ANTES de que electron-builder
// suba los archivos.
//
// Por qué: electron-builder sube el instalador y el .blockmap al mismo tiempo, y
// si la versión no existe, los dos intentan crearla. Uno gana y el otro falla
// con "422 Published releases must have a valid tag", y el instalador y el
// latest.yml no se suben. Si la versión ya existe, los dos sólo suben su archivo.
//
// Lee el token de GH_TOKEN, igual que electron-builder, y nunca lo imprime.
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const destino = pkg.build.publish.find((p) => p.provider === "github");
const tag = `v${pkg.version}`;
const token = process.env.GH_TOKEN;

async function preparar() {
  if (!token) {
    console.error("Falta GH_TOKEN en esta terminal. Ponlo y vuelve a correr npm run release.");
    return 1;
  }

  const api = `https://api.github.com/repos/${destino.owner}/${destino.repo}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "turkana-pos-release",
  };

  const existe = await fetch(`${api}/releases/tags/${tag}`, { headers });
  if (existe.ok) {
    console.log(`La versión ${tag} ya existe en GitHub; se suben los archivos que falten.`);
    return 0;
  }
  if (existe.status !== 404) {
    console.error(`GitHub contestó ${existe.status} al buscar ${tag}: ${await existe.text()}`);
    if (existe.status === 401) console.error("El GH_TOKEN no sirve o ya venció: crea uno nuevo.");
    return 1;
  }

  const r = await fetch(`${api}/releases`, {
    method: "POST",
    headers,
    body: JSON.stringify({ tag_name: tag, name: pkg.version, draft: false, prerelease: false }),
  });
  if (!r.ok) {
    console.error(`No se pudo crear la versión ${tag} (${r.status}): ${await r.text()}`);
    if (r.status === 401 || r.status === 403) console.error("Revisa que el token tenga Contents: Read and write en el repositorio.");
    return 1;
  }
  console.log(`Versión ${tag} creada en GitHub.`);
  return 0;
}

// exitCode y no process.exit(): en Windows, salir de golpe con un fetch recién
// cerrado hace tronar a Node (UV_HANDLE_CLOSING).
process.exitCode = await preparar();
