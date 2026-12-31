// @/lib/supabase/client para los componentes del admin web: el mismo cliente de
// la app, con la sesión de quien entró (subir fotos pasa por la RLS de Storage).
import { db } from "../supabase";
export const createClient = () => db;
