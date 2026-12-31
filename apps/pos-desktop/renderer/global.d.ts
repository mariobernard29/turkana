import type { Turkana } from "../electron/preload";

declare global {
  interface Window { turkana: Turkana }
}
export {};
