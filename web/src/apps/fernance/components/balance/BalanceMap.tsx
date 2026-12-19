import { GROUP_LABELS, GROUP_ORDER, isWholeMonth, monthName, moneyText, pctText, ribbonPath, spreadLabels, stackNodes, type BalanceColor } from "../../balance";
import type { FinanceBalance } from "../../types";

const W = 1000;
const H = 300;
const GAP = 12;
const MAX_SOURCES = 5;
/** Las columnas: los ingresos a la izquierda, lo que entró en el centro y a dónde se fue a la derecha. */
const X = { left: 236, leftW: 12, center: 500, centerW: 14, right: 804, rightW: 12 };

type Node = { key: string; label: string; value: number; color: BalanceColor };

/**
 * «El mapa de tu plata» (solo en pantallas anchas): de dónde entró cada peso y a dónde se fue, hasta hoy. Si salió más de
 * lo que entró, a la izquierda aparece «De lo que ya tenías». Solo lo real (lo proyectado no entra al mapa).
 */
export function BalanceMap({ data }: { data: FinanceBalance }) {
  const fm = (v: number) => moneyText(v, data.currency);
  const t = data.totals;
  const total = Math.max(t.income, t.outflow);
  if (total <= 0) return null;

  const incomes = data.incomes.filter((r) => r.amount > 0);
  const top = incomes.slice(0, MAX_SOURCES);
  const rest = incomes.slice(MAX_SOURCES).reduce((a, r) => a + r.amount, 0);
  const shortfall = t.outflow > t.income ? t.outflow - t.income : 0;
  const lefts: Node[] = [
    ...top.map((r) => ({ key: r.key, label: r.label, value: r.amount, color: "in" as const })),
    ...(rest > 0 ? [{ key: "rest", label: "Otros ingresos", value: rest, color: "in" as const }] : []),
    ...(shortfall > 0 ? [{ key: "had", label: "De lo que ya tenías", value: shortfall, color: "had" as const }] : []),
  ];
  const rights: Node[] = [
    ...GROUP_ORDER.filter((g) => t.groups[g] > 0).map((g) => ({ key: g, label: GROUP_LABELS[g], value: t.groups[g], color: g })),
    ...(t.left > 0 ? [{ key: "left", label: "Te quedó", value: t.left, color: "in" as const }] : []),
  ];
  if (!lefts.length || !rights.length) return null;

  const n = Math.max(lefts.length, rights.length);
  const scale = (H - 20 - GAP * (n - 1)) / total;
  const L = stackNodes(lefts, scale, H, GAP);
  const R = stackNodes(rights, scale, H, GAP);
  const centerH = total * scale;
  const cy = (H - centerH) / 2;

  // Las cintas: cada nodo ocupa su parte del centro, en orden.
  let acc = cy;
  const leftLinks = L.map((node) => {
    const h = node.value * scale;
    const path = ribbonPath(X.left + X.leftW, node.y, node.y + node.h, X.center, acc, acc + h);
    acc += h;
    return { node, path };
  });
  acc = cy;
  const rightLinks = R.map((node) => {
    const h = node.value * scale;
    const path = ribbonPath(X.center + X.centerW, acc, acc + h, X.right, node.y, node.y + node.h);
    acc += h;
    return { node, path };
  });

  const leftLabels = spreadLabels(
    L.map((nd) => nd.y + nd.h / 2),
    18,
    10,
    H - 8,
  );
  const rightLabels = spreadLabels(
    R.map((nd) => nd.y + nd.h / 2),
    36,
    16,
    H - 20,
  );

  const year = Number(data.today.slice(0, 4));
  const period = isWholeMonth(data.from, data.to) ? monthName(data.from.slice(0, 7), year) : "este periodo";
  const base = t.income >= t.outflow ? t.income : t.outflow;
  const pctOf = (v: number) => (base > 0 ? pctText((v / base) * 100) : "");
  const aria =
    `Entraron ${fm(t.income)}: ${lefts.filter((l) => l.key !== "had").map((l) => `${l.label} ${fm(l.value)}`).join(", ")}` +
    (shortfall > 0 ? `; y ${fm(shortfall)} salieron de lo que ya tenías` : "") +
    `. Se fueron ${rights.filter((r) => r.key !== "left").map((r) => `${fm(r.value)} a ${r.label.toLowerCase()}`).join(", ")}` +
    (t.left > 0 ? `, y te quedaron ${fm(t.left)}` : "") +
    ".";

  return (
    <section className="ff-card ff-bal-section ff-bal-map" aria-labelledby="ff-bal-map">
      <div className="ff-bal-head">
        <div>
          <h2 id="ff-bal-map" className="ff-section-title">
            El mapa de tu plata
          </h2>
          <p>De dónde entró cada peso de {period} y a dónde se fue{data.hasFuture ? ", hasta hoy" : ""}</p>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={aria}>
        {leftLinks.map(({ node, path }) => (
          <path key={`l-${node.key}`} d={path} className={`ff-bal-ribbon is-${node.color}`}>
            <title>
              {node.label}: {fm(node.value)}
            </title>
          </path>
        ))}
        {rightLinks.map(({ node, path }) => (
          <path key={`r-${node.key}`} d={path} className={`ff-bal-ribbon is-${node.color}`}>
            <title>
              {node.label}: {fm(node.value)} ({pctOf(node.value)})
            </title>
          </path>
        ))}
        {L.map((nd) => (
          <rect key={`ln-${nd.key}`} x={X.left} y={nd.y} width={X.leftW} height={nd.h} rx={nd.h > 6 ? 3 : 1} className={`ff-bal-node is-${nd.color}`} />
        ))}
        <rect x={X.center} y={cy} width={X.centerW} height={centerH} rx={3} className="ff-bal-node is-in" />
        {R.map((nd) => (
          <rect key={`rn-${nd.key}`} x={X.right} y={nd.y} width={X.rightW} height={nd.h} rx={nd.h > 6 ? 3 : 1} className={`ff-bal-node is-${nd.color}`} />
        ))}
        <g className="ff-bal-maptext">
          {L.map((nd, k) => (
            <text key={`lt-${nd.key}`} x={X.left - 12} y={leftLabels[k]} textAnchor="end" dominantBaseline="middle">
              <tspan className="is-name">{shorten(nd.label, Math.max(12, 30 - fm(nd.value).length))}</tspan> <tspan className="is-value">{fm(nd.value)}</tspan>
            </text>
          ))}
          <text x={X.center + X.centerW / 2} y={Math.max(14, cy - 10)} textAnchor="middle" className="is-name">
            {t.income >= t.outflow ? `Entró ${fm(t.income)}` : `Salió ${fm(t.outflow)}`}
          </text>
          {R.map((nd, k) => (
            <text key={`rt-${nd.key}`} x={X.right + X.rightW + 12} y={rightLabels[k] - 8} dominantBaseline="middle">
              <tspan className="is-name">{nd.label}</tspan>
              <tspan x={X.right + X.rightW + 12} dy="17" className="is-value">
                {fm(nd.value)} · {pctOf(nd.value)}
              </tspan>
            </text>
          ))}
        </g>
      </svg>
    </section>
  );
}

function shorten(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
