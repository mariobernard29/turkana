// next/image para los componentes del admin web: una <img> normal.
import type { ImgHTMLAttributes } from "react";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src: string; alt: string; fill?: boolean; sizes?: string; priority?: boolean; quality?: number; unoptimized?: boolean;
};

export default function Image({ fill, priority: _p, quality: _q, unoptimized: _u, style, ...rest }: Props) {
  const estilo = fill ? { position: "absolute" as const, inset: 0, width: "100%", height: "100%", ...style } : style;
  return <img {...rest} style={estilo} loading={rest.loading ?? "lazy"} />;
}
