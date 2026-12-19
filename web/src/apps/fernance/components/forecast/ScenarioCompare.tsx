import type { ReactNode } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CHANGE_LABELS } from "../../forecast";
import { formatMoney, formatMoneyShort, fullDate, monthYear } from "../../money";
import type { ScenarioComparison } from "../../types";
import { Assumptions } from "../credit/SolvePreview";

const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const n = (v: string | number | null | undefined) => Number(v ?? 0);
const keyLabel = (key: string) => (/^\d{4}-\d{2}$/.test(key) ? `${MONTHS_SHORT[Number(key.slice(5, 7)) - 1]} ${key.slice(2, 4)}` : key);
const keyTitle = (key: string) => (/^\d{4}-\d{2}$/.test(key) ? monthYear(`${key}-01`) : key);
const signed = (v: number) => (Math.round(v) === 0 ? formatMoney(0) : `${v > 0 ? "+" : "−"}${formatMoney(Math.abs(v))}`);

/** Lo de hoy en gris de contexto y el escenario en esmeralda (los colores de las otras gráficas). */
const SERIES = [
  { key: "before", label: "Lo de hoy", className: "", color: "var(--ff-chart-base)" },
  { key: "after", label: "Con el escenario", className: "is-term", color: "var(--ff-chart-term)" },
] as const;
type Point = { key: string; label: string; before: number; after: number };

function ChartTip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="ff-tip">
      <b>{keyTitle(p.key)}</b>
      {SERIES.map((s) => (
        <span key={s.key} className="ff-tip__row">
          <i className={`ff-legend__line ${s.className}`} aria-hidden="true" />
          {s.label}: {formatMoney(p[s.key])}
        </span>
      ))}
    </div>
  );
}

/** La frase de arriba: cuánto antes terminas y cuánto te ahorras (o lo contrario). */
function lead(d: ScenarioComparison): string {
  const m = d.diff.monthsEarlier;
  const saved = n(d.diff.interestSaved);
  const parts: string[] = [];
  if (m && m > 0) parts.push(`Terminarías de pagar tus deudas ${m === 1 ? "1 mes" : `${m} meses`} antes`);
  else if (m && m < 0) parts.push(`Terminarías de pagar tus deudas ${-m === 1 ? "1 mes" : `${-m} meses`} después`);
  else if (d.after.debtFreeDate) parts.push("Terminas tus deudas el mismo mes");
  else parts.push("Con el escenario alguna deuda no termina");
  if (saved > 0) parts.push(`te ahorras ${formatMoney(saved)} en intereses`);
  else if (saved < 0) parts.push(`pagas ${formatMoney(-saved)} más en intereses`);
  const closing = n(d.diff.closing);
  if (Math.round(closing) !== 0) parts.push(`al ${fullDate(d.to)} tendrías ${formatMoney(Math.abs(closing))} ${closing > 0 ? "más" : "menos"} en tus cuentas`);
  return parts.join(", ") + ".";
}

/** Antes y después de un escenario: deudas, intereses y la plata mes a mes. Es una simulación: nada cambia. */
export function ScenarioCompare({ data }: { data: ScenarioComparison }) {
  const b = data.before;
  const a = data.after;
  const points: Point[] = a.cash.periods.map((p, i) => ({
    key: p.key,
    label: keyLabel(p.key),
    before: n(b.cash.periods[i]?.closing),
    after: n(p.closing),
  }));
  const anyNegative = points.some((p) => p.before < 0 || p.after < 0);
  const rows: { label: string; before: ReactNode; after: ReactNode; diff: string; strong?: boolean }[] = [
    {
      label: "Sin deudas el",
      before: b.debtFreeDate ? monthYear(b.debtFreeDate) : "No termina",
      after: a.debtFreeDate ? monthYear(a.debtFreeDate) : "No termina",
      diff:
        data.diff.monthsEarlier === null || data.diff.monthsEarlier === 0
          ? "—"
          : data.diff.monthsEarlier > 0
            ? `${data.diff.monthsEarlier} ${data.diff.monthsEarlier === 1 ? "mes" : "meses"} antes`
            : `${-data.diff.monthsEarlier} ${data.diff.monthsEarlier === -1 ? "mes" : "meses"} después`,
      strong: true,
    },
    { label: "Intereses que faltan", before: formatMoney(b.totalInterest), after: formatMoney(a.totalInterest), diff: signed(n(a.totalInterest) - n(b.totalInterest)) },
    { label: "Total que pagas", before: formatMoney(b.totalPaid), after: formatMoney(a.totalPaid), diff: signed(n(a.totalPaid) - n(b.totalPaid)) },
    { label: `Plata al ${fullDate(data.to)}`, before: formatMoney(b.cash.closing), after: formatMoney(a.cash.closing), diff: signed(n(data.diff.closing)) },
    {
      label: "Lo más bajo",
      before: (
        <>
          {formatMoney(b.cash.lowest.balance)}
          <small className="ff-compare__sub">{fullDate(b.cash.lowest.date)}</small>
        </>
      ),
      after: (
        <>
          {formatMoney(a.cash.lowest.balance)}
          <small className="ff-compare__sub">{fullDate(a.cash.lowest.date)}</small>
        </>
      ),
      diff: signed(n(data.diff.lowest)),
    },
    { label: "Días en rojo", before: String(b.cash.redDays), after: String(a.cash.redDays), diff: String(a.cash.redDays - b.cash.redDays) },
  ];
  if (a.cash.endDebt !== null || b.cash.endDebt !== null)
    rows.push({
      label: "Deuda al final",
      before: b.cash.endDebt === null ? "—" : formatMoney(b.cash.endDebt),
      after: a.cash.endDebt === null ? "—" : formatMoney(a.cash.endDebt),
      diff: a.cash.endDebt !== null && b.cash.endDebt !== null ? signed(n(a.cash.endDebt) - n(b.cash.endDebt)) : "—",
    });

  return (
    <div className="ff-scencmp">
      <p className="ff-cta">
        <span>{lead(data)}</span>
      </p>
      {a.cash.firstRedDay && (
        <p className="ff-note ff-note--warning" role="status">
          Con el escenario tu saldo queda en rojo desde el {fullDate(a.cash.firstRedDay)} ({a.cash.redDays === 1 ? "1 día" : `${a.cash.redDays} días`}).
        </p>
      )}
      <div className="ff-compare">
        <table className="ff-compare__table ff-compare__table--3">
          <thead>
            <tr>
              <th scope="col">
                <span className="ff-sr">Dato</span>
              </th>
              <th scope="col">Lo de hoy</th>
              <th scope="col">Con el escenario</th>
              <th scope="col">Diferencia</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className={r.strong ? "is-strong" : undefined}>
                <th scope="row">{r.label}</th>
                <td>{r.before}</td>
                <td>{r.after}</td>
                <td>{r.diff}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {points.length > 1 && (
        <figure className="ff-chart">
          <figcaption className="ff-chart__head">
            <span className="ff-chart__title">Tu plata al cerrar cada mes</span>
          </figcaption>
          <ul className="ff-legend">
            {SERIES.map((s) => (
              <li key={s.key}>
                <i className={`ff-legend__line ${s.className}`} aria-hidden="true" />
                {s.label}
              </li>
            ))}
          </ul>
          <div className="ff-chart__plot" role="img" aria-label="La plata al cerrar cada mes, con lo de hoy y con el escenario. Los valores están en la tabla de abajo.">
            <ResponsiveContainer>
              <LineChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
                <XAxis dataKey="label" tick={{ fill: "var(--ff-muted)", fontSize: 11 }} axisLine={{ stroke: "var(--ff-line)" }} tickLine={false} minTickGap={20} interval="preserveStartEnd" />
                <YAxis tickFormatter={(v: number) => formatMoneyShort(v)} tick={{ fill: "var(--ff-muted)", fontSize: 11 }} axisLine={false} tickLine={false} width={78} />
                {anyNegative && <ReferenceLine y={0} stroke="var(--ff-cobre)" strokeWidth={1} />}
                <Tooltip content={<ChartTip />} cursor={{ stroke: "var(--ff-muted)", strokeWidth: 1 }} />
                {SERIES.map((s) => (
                  <Line
                    key={s.key}
                    type="linear"
                    dataKey={s.key}
                    name={s.label}
                    stroke={s.color}
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4, stroke: "var(--ff-surface)", strokeWidth: 2 }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <details className="ff-terms__more">
            <summary>Ver los valores mes a mes</summary>
            <div className="ff-chart__table" role="region" aria-label="La plata al cerrar cada mes" tabIndex={0}>
              <table className="ff-mini__table">
                <thead>
                  <tr>
                    <th scope="col">Mes</th>
                    <th scope="col" className="is-num">
                      Lo de hoy
                    </th>
                    <th scope="col" className="is-num">
                      Con el escenario
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((p) => (
                    <tr key={p.key}>
                      <td className="ff-nowrap">{keyTitle(p.key)}</td>
                      <td className="is-num">{formatMoney(p.before)}</td>
                      <td className="is-num">{formatMoney(p.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </figure>
      )}

      {(data.changes.length > 0 || data.strategy) && (
        <div className="ff-assume">
          <h4 className="ff-assume__title">Lo que se simula</h4>
          <ul>
            {data.changes.map((c, i) => (
              <li key={i}>
                {CHANGE_LABELS[c.kind]}
                {c.debtName ? ` · ${c.debtName}` : ""}
                {c.name && !c.debtName ? ` · ${c.name}` : ""}
                {c.amount ? ` · ${formatMoney(c.amount)}` : ""}
                {c.eaRate !== null ? ` · ${String(c.eaRate).replace(".", ",")} % E.A.` : ""}
                {c.termMonths ? ` · ${c.termMonths} meses` : ""}
                {` · ${c.endDate ? `del ${fullDate(c.date)} al ${fullDate(c.endDate)}` : fullDate(c.date)}`}
              </li>
            ))}
            {data.strategy && (
              <li>
                Estrategia {data.strategy.name.toLowerCase()} con {formatMoney(data.strategy.extraMonthly)} adicionales al mes
              </li>
            )}
          </ul>
        </div>
      )}
      {data.notes.map((t) => (
        <p key={t} className="ff-note">
          {t}
        </p>
      ))}
      <Assumptions items={data.assumptions} />
    </div>
  );
}
