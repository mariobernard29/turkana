// Pareja de app/admin/ajustes/pos-actions.ts: cajas e impresoras con la sesión
// de quien entró. La página de prueba va a la cola, que esta misma app vacía.
import * as aj from "@turkana/core/admin-ajustes";
import { db } from "../../../supabase";
import { ctx } from "../../../personal";

export type RegisterRow = aj.RegisterRow;
export type PrinterRow = aj.PrinterRow;
export type JobRow = aj.JobRow;

export const getRegisters = () => aj.loadRegisters(db);
export const saveRegister = (input: { id?: string; name: string; isActive: boolean }) => aj.saveRegister(ctx(), input);
export const deactivateRegister = (id: string) => aj.deactivateRegister(ctx(), id);
export const getPrinters = () => aj.loadPrinters(db);
export const getRecentJobs = (limit = 20) => aj.loadRecentJobs(db, limit);
export const savePrinter = (input: aj.PrinterInput) => aj.savePrinter(ctx(), input);
export const retryJob = (id: string) => aj.retryJob(ctx(), id);
export const deleteJob = (id: string) => aj.deleteJob(ctx(), id);
export const clearQueue = () => aj.clearQueue(ctx());
export const testPrint = (printerId: string) => aj.testPrint(ctx(), printerId);
