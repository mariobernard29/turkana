"use server";

// Cola de impresión: la lógica vive en @turkana/core/print-queue, compartida con
// pos-client. Aquí sólo se pone quién llama y de qué caja es el equipo (la
// cookie que lee el servidor).
import { cookies } from "next/headers";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { REGISTER_COOKIE } from "@/lib/pos-register";
import {
  enqueuePrintJob, printerStatus, type EnqueueInput, type EnqueueResult, type PrinterStatus,
} from "@turkana/core/print-queue";

export type { EnqueueResult, PrinterStatus };

async function currentRegisterId(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(REGISTER_COOKIE)?.value ?? null;
}

export async function getPrinterStatus(): Promise<PrinterStatus> {
  await requireStaff();
  return printerStatus(createAdminClient(), await currentRegisterId());
}

export async function enqueuePrint(input: EnqueueInput): Promise<EnqueueResult> {
  const staff = await requireStaff();
  return enqueuePrintJob(createAdminClient(), { registerId: await currentRegisterId(), staffId: staff.id }, input);
}
