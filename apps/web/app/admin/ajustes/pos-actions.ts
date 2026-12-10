"use server";

// Cajas e impresoras: lo que antes había que tocar a mano en el SQL Editor.
// La lógica vive en @turkana/core/admin-ajustes (la comparte la caja de
// escritorio); aquí sólo se pone la sesión y se refresca la página.
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import * as aj from "@turkana/core/admin-ajustes";

export type RegisterRow = aj.RegisterRow;
export type PrinterRow = aj.PrinterRow;
export type JobRow = aj.JobRow;
type Res = { ok: boolean; error?: string };

async function ctx() {
  const staff = await requireStaff();
  return { db: createAdminClient(), staffId: staff.id, role: staff.role, fullName: staff.fullName };
}

function done<T extends Res>(r: T, path: string): T {
  if (r.ok) revalidatePath(path);
  return r;
}

// ── Cajas ───────────────────────────────────────────────────────────────────
export async function getRegisters(): Promise<RegisterRow[]> {
  await requireStaff();
  return aj.loadRegisters(createAdminClient());
}

export async function saveRegister(input: { id?: string; name: string; isActive: boolean }): Promise<Res> {
  return done(await aj.saveRegister(await ctx(), input), "/admin/ajustes/cajas");
}

export async function deactivateRegister(id: string): Promise<Res> {
  return done(await aj.deactivateRegister(await ctx(), id), "/admin/ajustes/cajas");
}

// ── Impresoras ──────────────────────────────────────────────────────────────
export async function getPrinters(): Promise<PrinterRow[]> {
  await requireStaff();
  return aj.loadPrinters(createAdminClient());
}

export async function getRecentJobs(limit = 20): Promise<JobRow[]> {
  await requireStaff();
  return aj.loadRecentJobs(createAdminClient(), limit);
}

export async function savePrinter(input: aj.PrinterInput): Promise<Res> {
  return done(await aj.savePrinter(await ctx(), input), "/admin/ajustes/impresoras");
}

export async function retryJob(id: string): Promise<Res> {
  return done(await aj.retryJob(await ctx(), id), "/admin/ajustes/impresoras");
}

export async function deleteJob(id: string): Promise<Res> {
  return done(await aj.deleteJob(await ctx(), id), "/admin/ajustes/impresoras");
}

export async function clearQueue(): Promise<Res & { removed?: number }> {
  return done(await aj.clearQueue(await ctx()), "/admin/ajustes/impresoras");
}

export async function testPrint(printerId: string): Promise<Res> {
  return done(await aj.testPrint(await ctx(), printerId), "/admin/ajustes/impresoras");
}
