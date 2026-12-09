"use client";

// Lo que la web le pone al punto de venta de @turkana/pos-ui: la API con su
// interruptor (lib/pos-api.ts), la navegación, los enlaces y las imágenes de
// Next, y el refresco en vivo. Se configura al cargar este módulo, así que todo
// punto de entrada al POS lo importa primero (components/pos.tsx,
// lib/print-direct.ts). Electron tendrá el suyo, con pos-client directo.
import NextLink from "next/link";
import NextImage from "next/image";
import { useRouter } from "next/navigation";
import { configurarPos } from "@turkana/pos-ui/plataforma";
import type { PosApi } from "@turkana/pos-ui/api";
import * as api from "@/lib/pos-api";
import { useLiveRefresh } from "@/lib/use-live-refresh";
import { productImageUrl } from "@/lib/utils";

// Escrita campo por campo para que tsc compruebe que los DOS caminos del
// interruptor (server action y pos-client) tienen la forma que esperan los
// componentes.
const posApi: PosApi = {
  chargeSale: api.chargeSale,
  openSession: api.openSession,
  getSessionTotals: api.getSessionTotals,
  closeSession: api.closeSession,
  getCajaInfo: api.getCajaInfo,
  createCashDrop: api.createCashDrop,
  registerCashEntry: api.registerCashEntry,
  precut: api.precut,
  createLayawayFromCart: api.createLayawayFromCart,
  addLayawayPayment: api.addLayawayPayment,
  convertLayaway: api.convertLayaway,
  createCreditAccount: api.createCreditAccount,
  addCreditPayment: api.addCreditPayment,
  getAccountsData: api.getAccountsData,
  registerExchange: api.registerExchange,
  processSyncBatch: api.processSyncBatch,
  searchCustomers: api.searchCustomers,
  createPosCustomer: api.createPosCustomer,
  getOpenSessionInfo: api.getOpenSessionInfo,
  getPrinterStatus: api.getPrinterStatus,
  enqueuePrint: api.enqueuePrint,
  punch: api.punch,
  selectRegister: api.selectRegister,
  forgetRegister: api.forgetRegister,
};

configurarPos({
  api: posApi,
  useRouter,
  useLiveRefresh,
  Link: NextLink,
  Image: NextImage,
  imageUrl: productImageUrl,
});
