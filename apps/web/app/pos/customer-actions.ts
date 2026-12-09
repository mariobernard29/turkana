"use server";

// Clientes en el POS: buscar por nombre/teléfono/correo y crear al vuelo.
// Antes sólo se podía adjuntar un cliente registrado en Rewards por correo exacto,
// así que un cliente de mostrador (el típico de fiado) era imposible de asociar.
// La lógica vive en @turkana/core/pos-customers, compartida con pos-client.
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPosCustomerIn, searchPosCustomers, type PosCustomer } from "@turkana/core/pos-customers";

export type { PosCustomer };

export async function searchCustomers(q: string): Promise<PosCustomer[]> {
  await requireStaff();
  return searchPosCustomers(createAdminClient(), q);
}

export async function createPosCustomer(input: {
  name: string; phone?: string; email?: string;
}): Promise<{ ok: boolean; customer?: PosCustomer; error?: string }> {
  await requireStaff();
  return createPosCustomerIn(createAdminClient(), input);
}
