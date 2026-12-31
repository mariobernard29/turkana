import { cookies } from "next/headers";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { REGISTER_COOKIE } from "@/lib/pos-register";
import { PosOpen, PosRegisterPicker, PosSale } from "@/components/pos";
import { horasDeTurnoLargo, loadPickerRegisters, loadPos, loadRegister } from "@turkana/core/pos-pantalla";

export const dynamic = "force-dynamic";

// La carga vive en @turkana/core/pos-pantalla: la misma que usa la caja de
// escritorio, allá con la sesión de la cajera.
export default async function PosPage() {
  await requireStaff("/pos");

  const jar = await cookies();
  const db = createAdminClient();

  // Sin caja asignada (equipo nuevo, o la caja se dio de baja) no se puede
  // cobrar: no habría a qué corte mandar el dinero.
  const register = await loadRegister(db, jar.get(REGISTER_COOKIE)?.value ?? null);
  if (!register) {
    return <PosRegisterPicker registers={await loadPickerRegisters(db)} />;
  }

  const { session, products, categories } = await loadPos(db, register.id);
  if (!session) {
    return <PosOpen register={register} />;
  }

  return (
    <PosSale
      session={{ id: session.id }}
      products={products}
      categories={categories}
      shiftHours={await horasDeTurnoLargo(db, session.opened_at)}
    />
  );
}
