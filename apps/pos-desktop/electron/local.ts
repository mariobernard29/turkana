// La base local de la caja: userData/turkana.db, SQLite.
//
// Guarda lo que tiene que sobrevivir a todo —cerrar la app, apagar la PC, que
// Windows limpie el navegador— para poder cobrar sin internet:
//
// · outbox    — ventas hechas sin conexión, hasta que la base las confirme.
//               Una venta aquí es dinero que ya entró al cajón: nunca se borra
//               una que no esté confirmada.
// · catalogo  — el último catálogo que se cargó, para seguir cobrando sin red.
// · pantalla  — lo último que se cargó de cada caja (turno, productos), para
//               poder abrir la app sin internet.
//
// Usa node:sqlite, que ya viene con el Node de Electron: sin módulos nativos que
// compilar ni que se rompan al actualizar Electron.
import { app } from "electron";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

let base: DatabaseSync | null = null;

function db(): DatabaseSync {
  if (base) return base;
  base = new DatabaseSync(join(app.getPath("userData"), "turkana.db"));
  // WAL + synchronous=FULL: una venta escrita aquí sobrevive a un apagón.
  base.exec(`
    pragma journal_mode = wal;
    pragma synchronous = full;
    create table if not exists outbox (
      client_op_id text primary key,
      op           text not null,
      status       text not null check (status in ('pending','synced','conflict','error')),
      error        text,
      created_at   text not null,
      updated_at   text not null
    );
    create index if not exists outbox_status on outbox(status);
    create table if not exists kv (
      clave      text primary key,
      valor      text not null,
      guardado   text not null
    );
  `);
  return base;
}

export type EstadoOp = "pending" | "synced" | "conflict" | "error";
const ESTADOS = new Set<EstadoOp>(["pending", "synced", "conflict", "error"]);
const ahora = () => new Date().toISOString();

export const outbox = {
  // Guardar una venta. Si ya existe (mismo client_op_id), no se pisa: la
  // primera versión es la que la cajera cobró.
  poner(op: { clientOpId: string; createdAtIso?: string } & Record<string, unknown>) {
    if (typeof op?.clientOpId !== "string" || !op.clientOpId) throw new Error("Venta sin identificador");
    db().prepare(
      `insert into outbox (client_op_id, op, status, created_at, updated_at)
       values (?, ?, 'pending', ?, ?) on conflict (client_op_id) do nothing`,
    ).run(op.clientOpId, JSON.stringify(op), op.createdAtIso ?? ahora(), ahora());
  },
  pendientes(): unknown[] {
    const filas = db().prepare(
      `select op, status, error from outbox where status in ('pending','error') order by created_at`,
    ).all() as { op: string; status: string; error: string | null }[];
    return filas.map((f) => ({ ...JSON.parse(f.op), status: f.status, error: f.error ?? undefined }));
  },
  marcar(clientOpId: string, status: EstadoOp, error?: string) {
    if (!ESTADOS.has(status)) throw new Error(`Estado inválido: ${status}`);
    db().prepare(`update outbox set status = ?, error = ?, updated_at = ? where client_op_id = ?`)
      .run(status, error ?? null, ahora(), String(clientOpId));
  },
  conteo(): { pending: number; conflict: number } {
    const r = db().prepare(
      `select sum(status in ('pending','error')) as pending, sum(status = 'conflict') as conflict from outbox`,
    ).get() as { pending: number | null; conflict: number | null };
    return { pending: r.pending ?? 0, conflict: r.conflict ?? 0 };
  },
  // Lo confirmado se guarda un mes como constancia y luego se limpia. Lo no
  // confirmado no se toca nunca.
  limpiar() {
    const limite = new Date(Date.now() - 30 * 86_400_000).toISOString();
    db().prepare(`delete from outbox where status = 'synced' and updated_at < ?`).run(limite);
  },
};

export const kv = {
  guardar(clave: string, valor: unknown) {
    db().prepare(
      `insert into kv (clave, valor, guardado) values (?, ?, ?)
       on conflict (clave) do update set valor = excluded.valor, guardado = excluded.guardado`,
    ).run(String(clave), JSON.stringify(valor), ahora());
  },
  leer(clave: string): { valor: unknown; guardado: string } | null {
    const f = db().prepare(`select valor, guardado from kv where clave = ?`).get(String(clave)) as
      { valor: string; guardado: string } | undefined;
    return f ? { valor: JSON.parse(f.valor), guardado: f.guardado } : null;
  },
};
