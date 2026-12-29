import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import { donutSlices } from "../../dashboard";
import { formatMoney, fullDate } from "../../money";
import type { DebtDistribution, DebtSlice } from "../../types";
import { FfHelp } from "../FfHelp";

const BASE = "/app/fernance";
const colorOf = (c: number | null) => (c === null ? "var(--ff-chart-base)" : `var(--ff-cat-${c + 1})`);
const pctText = (n: number) => `${n.toFixed(1).replace(".", ",").replace(",0", "")} %`;

function Detail({ s }: { s: DebtSlice }) {
  const facts = [
    { label: "Capital pendiente", value: formatMoney(s.principal) },
    { label: "Deuda hoy (estimado)", value: s.currentDebt === null ? null : formatMoney(s.currentDebt) },
    { label: "Intereses causados (estimado)", value: s.accruedInterest === null ? null : formatMoney(s.accruedInterest) },
    { label: "Intereses y cargos que faltan", value: s.pendingCost === null ? null : formatMoney(s.pendingCost) },
    { label: "Total por pagar (proyectado)", value: s.projectedTotal === null ? null : formatMoney(s.projectedTotal) },
    { label: "Termina (con tu plan)", value: s.payoffDate ? fullDate(s.payoffDate) : null },
  ].filter((f) => f.value !== null);
  return (
    <>
      <dl className="ff-chart__facts">
        {facts.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      {s.converted && <p className="ff-hint">Está en otra moneda: aquí va en pesos, con la tasa de referencia (estimado).</p>}
      <Link to={`${BASE}/credits/${s.creditId}`}>Ver el crédito completo</Link>
    </>
  );
}

/** Cuánto es cada crédito dentro del capital pendiente. Al tocar uno (en la dona o en la lista) sale su detalle. */
export function DebtDonut({ d }: { d: DebtDistribution }) {
  const slices = useMemo(() => donutSlices(d.slices), [d]);
  const [picked, setPicked] = useState<string | null>(null);
  const sel = slices.find((s) => s.id === picked) ?? null;
  const toggle = (id: string) => setPicked((cur) => (cur === id ? null : id));

  return (
    <section className="ff-card ff-donut" id="ff-dash-reparto" tabIndex={-1} aria-labelledby="ff-donut-title">
      <h2 id="ff-donut-title" className="ff-section-title">
        ¿En qué está repartida tu deuda? <FfHelp term="capital" />
      </h2>
      {slices.length === 0 ? (
        <p className="ff-hint">Ningún crédito activo dice cuánto es capital. Escribe su tasa de interés y aquí ves el reparto.</p>
      ) : (
        <>
          <div className="ff-donut__body">
            <div className="ff-donut__plot" aria-hidden="true">
              <ResponsiveContainer>
                <PieChart>
                  <Pie
                    data={slices}
                    dataKey="principal"
                    nameKey="name"
                    innerRadius="64%"
                    outerRadius="96%"
                    startAngle={90}
                    endAngle={-270}
                    stroke="var(--ff-surface)"
                    strokeWidth={2}
                    isAnimationActive={false}
                    onClick={(_, i) => toggle(slices[i].id)}
                  >
                    {slices.map((s) => (
                      <Cell key={s.id} fill={colorOf(s.color)} fillOpacity={sel && sel.id !== s.id ? 0.35 : 1} cursor="pointer" />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="ff-donut__center">
                <span>{sel ? pctText(sel.pct) : "Capital"}</span>
                <b>{formatMoney(sel ? sel.principal : d.total)}</b>
              </div>
            </div>
            <ul className="ff-donut__list" aria-label="Capital pendiente por crédito">
              {slices.map((s) => (
                <li key={s.id}>
                  <button type="button" aria-pressed={s.id === picked} onClick={() => toggle(s.id)}>
                    <i style={{ background: colorOf(s.color) }} aria-hidden="true" />
                    <span className="ff-donut__name">{s.name}</span>
                    <span className="ff-donut__val">{formatMoney(s.principal)}</span>
                    <span className="ff-donut__pct">{pctText(s.pct)}</span>
                  </button>
                </li>
              ))}
              <li className="ff-donut__total">
                <span>Capital pendiente</span>
                <b>{formatMoney(d.total)}</b>
              </li>
            </ul>
          </div>
          {sel ? (
            <div className="ff-donut__detail" role="region" aria-live="polite" aria-label={`Detalle de ${sel.name}`}>
              <h3>{sel.name}</h3>
              {sel.one ? (
                <Detail s={sel.one} />
              ) : (
                <ul className="ff-donut__others">
                  {sel.others.map((o) => (
                    <li key={o.creditId}>
                      <Link to={`${BASE}/credits/${o.creditId}`}>{o.name}</Link> <span>{formatMoney(o.principal)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <p className="ff-hint">Toca un crédito para ver su detalle.</p>
          )}
        </>
      )}
      {d.slices.some((s) => s.ownership && s.ownership !== "OWN") && <p className="ff-hint">Los créditos compartidos y los que ayudas a pagar van completos, como en «Capital pendiente».</p>}
      {d.apart.length > 0 && (
        <p className="ff-hint">
          No están en la dona, porque no se sabe qué parte es capital:{" "}
          {d.apart.map((a, i) => (
            <span key={a.id}>
              {i > 0 ? ", " : ""}
              <Link to={`${BASE}/${a.kind === "card" ? "cards" : "credits"}/${a.id}`}>{a.name}</Link> (<span className="ff-nowrap">{formatMoney(a.amount)}</span>)
            </span>
          ))}
          .
        </p>
      )}
    </section>
  );
}
