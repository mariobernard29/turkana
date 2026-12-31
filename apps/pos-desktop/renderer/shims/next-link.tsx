// next/link para los componentes del admin web: un enlace que cambia de
// pantalla dentro de la app.
import type { AnchorHTMLAttributes, ReactNode } from "react";
import { navegar } from "../eventos";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string; children?: ReactNode; prefetch?: boolean; scroll?: boolean };

export default function Link({ href, children, prefetch: _p, scroll: _s, onClick, ...rest }: Props) {
  return (
    <a
      {...rest}
      href="#"
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        e.preventDefault();
        if (/^https?:\/\//.test(href)) window.open(href, "_blank");
        else navegar(href);
      }}
    >
      {children}
    </a>
  );
}
