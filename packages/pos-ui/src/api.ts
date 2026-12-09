// Las operaciones del punto de venta, tal como las ven los componentes.
//
// La forma la dicta @turkana/core/pos-client (sin su primer argumento, la
// conexión a la base, que pone cada app). La web las resuelve con su
// interruptor (apps/web/lib/pos-api.ts: server action o pos-client); Electron
// las resolverá con pos-client directo. Los componentes importan de aquí con
// los mismos nombres de siempre.
import type * as c from "@turkana/core/pos-client";
import type { EnqueueInput, EnqueueResult, PrinterStatus } from "@turkana/core/print-queue";
import { plataforma } from "./plataforma";

type SinDb<F> = F extends (db: never, ...a: infer A) => infer R ? (...a: A) => R : never;

export type PosApi = {
  chargeSale: SinDb<typeof c.chargeSale>;
  openSession: SinDb<typeof c.openSession>;
  getSessionTotals: SinDb<typeof c.getSessionTotals>;
  closeSession: SinDb<typeof c.closeSession>;
  getCajaInfo: SinDb<typeof c.getCajaInfo>;
  createCashDrop: SinDb<typeof c.createCashDrop>;
  registerCashEntry: SinDb<typeof c.registerCashEntry>;
  precut: SinDb<typeof c.precut>;
  createLayawayFromCart: SinDb<typeof c.createLayawayFromCart>;
  addLayawayPayment: SinDb<typeof c.addLayawayPayment>;
  convertLayaway: SinDb<typeof c.convertLayaway>;
  createCreditAccount: SinDb<typeof c.createCreditAccount>;
  addCreditPayment: SinDb<typeof c.addCreditPayment>;
  getAccountsData: SinDb<typeof c.getAccountsData>;
  registerExchange: SinDb<typeof c.registerExchange>;
  processSyncBatch: SinDb<typeof c.processSyncBatch>;
  searchCustomers: SinDb<typeof c.searchCustomers>;
  createPosCustomer: SinDb<typeof c.createPosCustomer>;
  getOpenSessionInfo: SinDb<typeof c.getOpenSessionInfo>;
  getPrinterStatus: () => Promise<PrinterStatus>;
  enqueuePrint: (input: EnqueueInput) => Promise<EnqueueResult>;
  punch: (input: { code: string; pin: string; deviceId?: string }) => Promise<c.PunchResult>;
  // Qué caja es este equipo. En la web escriben la cookie que lee el servidor.
  selectRegister: (registerId: string) => Promise<{ ok: boolean; error?: string }>;
  forgetRegister: () => Promise<{ ok: boolean }>;
};

export type {
  SaleResult, SaleInput, CajaInfo, Comprobante, AbonoResult, SyncOp, SyncResult, PunchResult,
} from "@turkana/core/pos-client";
export type CreditInput = NonNullable<c.SaleInput["credit"]>;
export type { AccountsData } from "@turkana/core/pos-accounts";
export type { PosCustomer } from "@turkana/core/pos-customers";
export type { PrinterStatus, EnqueueResult } from "@turkana/core/print-queue";

function op<K extends keyof PosApi>(k: K): PosApi[K] {
  return ((...a: unknown[]) => (plataforma().api[k] as (...x: unknown[]) => unknown)(...a)) as PosApi[K];
}

export const chargeSale = op("chargeSale");
export const openSession = op("openSession");
export const getSessionTotals = op("getSessionTotals");
export const closeSession = op("closeSession");
export const getCajaInfo = op("getCajaInfo");
export const createCashDrop = op("createCashDrop");
export const registerCashEntry = op("registerCashEntry");
export const precut = op("precut");
export const createLayawayFromCart = op("createLayawayFromCart");
export const addLayawayPayment = op("addLayawayPayment");
export const convertLayaway = op("convertLayaway");
export const createCreditAccount = op("createCreditAccount");
export const addCreditPayment = op("addCreditPayment");
export const getAccountsData = op("getAccountsData");
export const registerExchange = op("registerExchange");
export const processSyncBatch = op("processSyncBatch");
export const searchCustomers = op("searchCustomers");
export const createPosCustomer = op("createPosCustomer");
export const getOpenSessionInfo = op("getOpenSessionInfo");
export const getPrinterStatus = op("getPrinterStatus");
export const enqueuePrint = op("enqueuePrint");
export const punch = op("punch");
export const selectRegister = op("selectRegister");
export const forgetRegister = op("forgetRegister");
