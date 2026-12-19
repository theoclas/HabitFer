import { useEffect, useState, type ReactNode, type RefObject } from "react";
import type { BalanceColor } from "../../balance";

/** Un cuadrito de color (la identidad de cada cosa en las gráficas). `projected` lo raya. */
export function Swatch({ color, projected, className = "" }: { color: BalanceColor | "mix" | "debt" | "ring" | "move"; projected?: boolean; className?: string }) {
  return <span className={`ff-bal-sw is-${color}${projected ? " ff-bal-proj" : ""} ${className}`.trim()} aria-hidden="true" />;
}

/** «Proyectado»: lo que se espera, no plata que ya se movió. */
export function ProjectedBadge({ children = "Proyectado" }: { children?: ReactNode }) {
  return <span className="ff-bal-badge">{children}</span>;
}

/** Una barra horizontal con partes (cada una con su color; las proyectadas, rayadas). `max` es el 100 % del ancho. */
export function HBar({ parts, max }: { parts: { color: BalanceColor; value: number; projected?: boolean; title?: string }[]; max: number }) {
  const shown = parts.filter((p) => p.value > 0);
  return (
    <span className="ff-bal-bar" aria-hidden="true">
      {shown.map((p, i) => (
        <span
          key={i}
          className={`ff-bal-fill is-${p.color}${p.projected ? " ff-bal-proj" : ""}`}
          style={{ width: `${max > 0 ? Math.max(0.8, (p.value / max) * 100) : 0}%` }}
          title={p.title}
        />
      ))}
    </span>
  );
}

/** El ancho de un elemento (para saber cuántas etiquetas caben en el eje). */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** «Ver tabla»: los mismos números de la gráfica, en una tabla. */
export function TableToggle({ label = "Ver tabla", children }: { label?: string; children: ReactNode }) {
  return (
    <details className="ff-bal-details">
      <summary>{label}</summary>
      <div className="ff-bal-tablewrap" role="region" aria-label={label} tabIndex={0}>
        {children}
      </div>
    </details>
  );
}
