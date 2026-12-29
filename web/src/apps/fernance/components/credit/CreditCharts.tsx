import { useState, type ReactElement, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMoneyIn, formatMoneyShort, fullDate, monthYear, shortDate, toAmount } from "../../money";
import type { CreditCharts } from "../../types";

/**
 * Las seis gráficas de un crédito (sección 24). Todas salen de la API (el motor arma las series): aquí solo se dibujan.
 * Cada una trae su leyenda, una ayuda al pasar el dedo o el mouse y «Ver tabla» con los mismos números.
 * Colores: --ff-chart-capital / interest / charges para las partes de una cuota (validados para daltonismo y contraste
 * en claro y oscuro) y --ff-chart-term / --ff-chart-base para las líneas (lo tuyo frente a la referencia).
 */

export type LegendItem = { label: string; className: string; shape: "line" | "dash" | "box" };

const num = (v: string | number | null | undefined) => toAmount(v) ?? 0;
const dayMs = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const keyOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const AXIS_TICK = { fill: "var(--ff-muted)", fontSize: 11 };
export const ACTIVE_DOT = { r: 4, stroke: "var(--ff-surface)", strokeWidth: 2 };

function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="ff-legend">
      {items.map((s) => (
        <li key={s.label}>
          <i className={s.shape === "box" ? `ff-legend__box ${s.className}` : `ff-legend__line ${s.className}${s.shape === "dash" ? " is-dash" : ""}`} aria-hidden="true" />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

/** El marco de cada gráfica: título, leyenda, «Ver tabla» y la nota de por qué falta (si falta). */
export function ChartFrame({
  title,
  legend,
  ariaLabel,
  table,
  children,
  footer,
}: {
  title: string;
  legend: LegendItem[];
  ariaLabel: string;
  table: ReactNode;
  children: ReactElement;
  footer?: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <figure className="ff-chart">
      <figcaption className="ff-chart__head">
        <span className="ff-chart__title">{title}</span>
        <button type="button" className="ff-linkbtn" aria-expanded={showTable} onClick={() => setShowTable((s) => !s)}>
          {showTable ? "Ver gráfica" : "Ver tabla"}
        </button>
      </figcaption>
      {/* Una sola serie no lleva leyenda, salvo si es punteada: ahí la leyenda dice que es estimado. */}
      {!showTable && (legend.length > 1 || legend.some((l) => l.shape === "dash")) && <Legend items={legend} />}
      {showTable ? (
        <div className="ff-chart__table" role="region" aria-label={`${title}: tabla`} tabIndex={0}>
          {table}
        </div>
      ) : (
        <div className="ff-chart__plot" role="img" aria-label={`${ariaLabel} Usa «Ver tabla» para ver los valores.`}>
          <ResponsiveContainer>{children}</ResponsiveContainer>
        </div>
      )}
      {footer}
    </figure>
  );
}

function Missing({ title, text }: { title: string; text: string | null }) {
  return (
    <div className="ff-chart ff-chart--missing">
      <span className="ff-chart__title">{title}</span>
      <p className="ff-hint">{text ?? "Todavía no hay datos para esta gráfica."}</p>
    </div>
  );
}

export type TipRow = { label: string; className: string; shape: LegendItem["shape"]; value: string };
export function Tip({ title, rows, total }: { title: string; rows: TipRow[]; total?: string }) {
  return (
    <div className="ff-tip">
      <b>{title}</b>
      {rows.map((r) => (
        <span key={r.label} className="ff-tip__row">
          <i className={r.shape === "box" ? `ff-legend__box ${r.className}` : `ff-legend__line ${r.className}${r.shape === "dash" ? " is-dash" : ""}`} aria-hidden="true" />
          {r.label}: {r.value}
        </span>
      ))}
      {total && <span className="ff-tip__row ff-tip__total">{total}</span>}
    </div>
  );
}

/* ---------------------------------------------------------------- 1. Saldo pendiente */

export function BalanceChart({ data }: { data: CreditCharts }) {
  const principal = data.balance.kind === "PRINCIPAL";
  const title = principal ? "Capital pendiente en el tiempo" : "Lo que debes en el tiempo";
  const fm = (v: number | string | null) => formatMoneyIn(v, data.currency);
  if (data.balance.points.length < 2) return <Missing title={title} text={data.balance.message ?? "Todavía no hay fechas para dibujar el saldo."} />;
  const points = data.balance.points.map((p) => ({
    t: dayMs(p.date),
    date: p.date,
    real: p.real === null ? null : num(p.real),
    projected: p.projected === null ? null : num(p.projected),
  }));
  const realItem: LegendItem = { label: principal ? "Lo que debías (real)" : "Lo que debías", className: "is-term", shape: "line" };
  const projectedItem: LegendItem = { label: principal ? "Lo que falta según la tabla (estimado)" : "Lo que falta por pagar", className: "is-term", shape: "dash" };
  // Una serie de un solo punto (hoy) no se ve como línea: no se anuncia en la leyenda.
  const legend = [
    ...(points.filter((p) => p.real !== null).length > 1 ? [realItem] : []),
    ...(points.filter((p) => p.projected !== null).length > 1 ? [projectedItem] : []),
  ];
  const todayMs = dayMs(data.today);
  // «Hoy» solo si cae entre el primer y el último punto (en un borde tapa el eje).
  const inRange = todayMs > points[0].t && todayMs < points[points.length - 1].t;
  return (
    <ChartFrame
      title={title}
      legend={legend}
      ariaLabel={`${title}: lo real hasta hoy y lo que falta desde hoy.`}
      table={
        <table className="ff-mini__table">
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              <th scope="col" className="is-num">
                Real
              </th>
              <th scope="col" className="is-num">
                {principal ? "Según la tabla" : "Falta"}
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date}>
                <td className="ff-nowrap">
                  {shortDate(p.date)}
                  {p.date === data.today ? " (hoy)" : ""}
                </td>
                <td className="is-num">{p.real === null ? "—" : fm(p.real)}</td>
                <td className="is-num">{p.projected === null ? "—" : fm(p.projected)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      footer={data.balance.message ? <p className="ff-hint">{data.balance.message}</p> : null}
    >
      <LineChart data={points} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickFormatter={(v: number) => monthYear(keyOf(v))}
          tick={AXIS_TICK}
          axisLine={{ stroke: "var(--ff-line)" }}
          tickLine={false}
          minTickGap={28}
        />
        <YAxis tickFormatter={(v: number) => formatMoneyShort(v, data.currency)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={78} />
        {inRange && <ReferenceLine x={todayMs} stroke="var(--ff-muted)" strokeDasharray="2 3" label={{ value: "Hoy", position: "insideTopRight", fill: "var(--ff-muted)", fontSize: 11 }} />}
        <Tooltip
          cursor={{ stroke: "var(--ff-muted)", strokeWidth: 1 }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0].payload as (typeof points)[number];
            const rows: TipRow[] = [];
            if (p.real !== null) rows.push({ ...realItem, value: fm(p.real) });
            if (p.projected !== null && (p.date !== data.today || p.real === null)) rows.push({ ...projectedItem, value: fm(p.projected) });
            return <Tip title={`${fullDate(p.date)}${p.date === data.today ? " (hoy)" : ""}`} rows={rows} />;
          }}
        />
        <Line type="linear" dataKey="real" stroke="var(--ff-chart-term)" strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} connectNulls={false} isAnimationActive={false} />
        <Line
          type="linear"
          dataKey="projected"
          stroke="var(--ff-chart-term)"
          strokeWidth={2}
          strokeDasharray="6 4"
          dot={false}
          activeDot={ACTIVE_DOT}
          connectNulls={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartFrame>
  );
}

/* ---------------------------------------------------------------- partes de una cuota (2 y 3) */

const PARTS = [
  { key: "principal", label: "Capital", className: "is-capital", color: "var(--ff-chart-capital)" },
  { key: "interest", label: "Intereses", className: "is-interest", color: "var(--ff-chart-interest)" },
  { key: "charges", label: "Seguros y cargos", className: "is-charges", color: "var(--ff-chart-charges)" },
] as const;
type PartKey = (typeof PARTS)[number]["key"];

function partsIn<T extends Record<PartKey, string>>(rows: T[]) {
  const hasCharges = rows.some((r) => num(r.charges) > 0);
  return PARTS.filter((p) => p.key !== "charges" || hasCharges);
}

/** 2. Capital frente a intereses, por año. */
export function YearsChart({ data }: { data: CreditCharts }) {
  const title = "Capital e intereses por año";
  const rows = data.years.rows;
  if (!rows?.length) return <Missing title={title} text={data.years.message} />;
  const fm = (v: number | string) => formatMoneyIn(v, data.currency);
  const parts = partsIn(rows);
  const points = rows.map((r) => ({ year: r.year, principal: num(r.principal), interest: num(r.interest), charges: num(r.charges), total: num(r.total) }));
  const totals = parts.map((p) => ({ ...p, sum: points.reduce((s, r) => s + r[p.key], 0) }));
  return (
    <ChartFrame
      title={title}
      legend={parts.map((p) => ({ label: p.label, className: p.className, shape: "box" }))}
      ariaLabel={`${title}: barras apiladas con lo que se paga cada año en capital, intereses${parts.length === 3 ? " y seguros" : ""}.`}
      table={
        <table className="ff-mini__table">
          <thead>
            <tr>
              <th scope="col">Año</th>
              {parts.map((p) => (
                <th key={p.key} scope="col" className="is-num">
                  {p.label}
                </th>
              ))}
              <th scope="col" className="is-num">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((r) => (
              <tr key={r.year}>
                <td>{r.year}</td>
                {parts.map((p) => (
                  <td key={p.key} className="is-num">
                    {fm(r[p.key])}
                  </td>
                ))}
                <td className="is-num">{fm(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      footer={
        <p className="ff-hint">
          En total: {totals.map((t, k) => `${k ? (k === totals.length - 1 ? " y " : ", ") : ""}${fm(t.sum)} de ${t.label.toLowerCase()}`).join("")}.
        </p>
      }
    >
      <BarChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barCategoryGap="18%" maxBarSize={56}>
        <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
        <XAxis dataKey="year" tick={AXIS_TICK} axisLine={{ stroke: "var(--ff-line)" }} tickLine={false} />
        <YAxis tickFormatter={(v: number) => formatMoneyShort(v, data.currency)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={78} />
        <Tooltip
          cursor={{ fill: "var(--ff-sunk)" }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const r = payload[0].payload as (typeof points)[number];
            return <Tip title={r.year} rows={parts.map((p) => ({ label: p.label, className: p.className, shape: "box", value: fm(r[p.key]) }))} total={`Total: ${fm(r.total)}`} />;
          }}
        />
        {parts.map((p, k) => (
          <Bar
            key={p.key}
            dataKey={p.key}
            stackId="a"
            fill={p.color}
            stroke="var(--ff-surface)"
            strokeWidth={1.5}
            radius={k === parts.length - 1 ? [4, 4, 0, 0] : 0}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ChartFrame>
  );
}

/** 3. Cómo se reparte cada cuota: barras apiladas (o áreas, si son muchas cuotas). */
export function InstallmentsChart({ data }: { data: CreditCharts }) {
  const title = "Cómo se reparte cada cuota";
  const rows = data.installments.rows;
  if (!rows?.length) return <Missing title={title} text={data.installments.message} />;
  const fm = (v: number | string) => formatMoneyIn(v, data.currency);
  const parts = partsIn(rows);
  const points = rows.map((r) => ({ seq: r.seq, date: r.date, principal: num(r.principal), interest: num(r.interest), charges: num(r.charges), payment: num(r.payment) }));
  const next = points.find((p) => p.date >= data.today);
  const many = points.length > 72;
  const legend: LegendItem[] = parts.map((p) => ({ label: p.label, className: p.className, shape: "box" }));
  const first = points[0];
  const last = points[points.length - 1];
  const tooltip = (
    <Tooltip
      cursor={many ? { stroke: "var(--ff-muted)", strokeWidth: 1 } : { fill: "var(--ff-sunk)" }}
      content={({ active, payload }) => {
        if (!active || !payload?.length) return null;
        const r = payload[0].payload as (typeof points)[number];
        return (
          <Tip
            title={`Cuota ${r.seq} · ${fullDate(r.date)}`}
            rows={parts.map((p) => ({ label: p.label, className: p.className, shape: "box", value: fm(r[p.key]) }))}
            total={`Cuota: ${fm(r.payment)}`}
          />
        );
      }}
    />
  );
  const axes = (
    <>
      <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
      <XAxis dataKey="seq" tick={AXIS_TICK} axisLine={{ stroke: "var(--ff-line)" }} tickLine={false} minTickGap={16} />
      <YAxis tickFormatter={(v: number) => formatMoneyShort(v, data.currency)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={78} />
      {next && next.seq !== first.seq && (
        <ReferenceLine x={next.seq} stroke="var(--ff-muted)" strokeDasharray="2 3" label={{ value: "Hoy", position: "insideTopRight", fill: "var(--ff-muted)", fontSize: 11 }} />
      )}
      {tooltip}
    </>
  );
  return (
    <ChartFrame
      title={title}
      legend={legend}
      ariaLabel={`${title}: para cada cuota, cuánto va a capital, cuánto a intereses${parts.length === 3 ? " y cuánto a seguros" : ""}. Al principio pesan más los intereses.`}
      table={
        <table className="ff-mini__table">
          <thead>
            <tr>
              <th scope="col">Cuota</th>
              <th scope="col">Fecha</th>
              {parts.map((p) => (
                <th key={p.key} scope="col" className="is-num">
                  {p.label}
                </th>
              ))}
              <th scope="col" className="is-num">
                Cuota
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((r) => (
              <tr key={r.seq}>
                <td>{r.seq}</td>
                <td className="ff-nowrap">{shortDate(r.date)}</td>
                {parts.map((p) => (
                  <td key={p.key} className="is-num">
                    {fm(r[p.key])}
                  </td>
                ))}
                <td className="is-num">{fm(r.payment)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      footer={
        <p className="ff-hint">
          En la cuota {first.seq}, {fm(first.interest)} son intereses y {fm(first.principal)} capital; en la {last.seq}, {fm(last.interest)} y {fm(last.principal)}.
        </p>
      }
    >
      {many ? (
        <AreaChart data={points} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
          {axes}
          {parts.map((p) => (
            <Area key={p.key} type="stepAfter" dataKey={p.key} stackId="a" fill={p.color} fillOpacity={1} stroke="var(--ff-surface)" strokeWidth={1} isAnimationActive={false} />
          ))}
        </AreaChart>
      ) : (
        <BarChart data={points} margin={{ top: 12, right: 12, left: 0, bottom: 0 }} barCategoryGap={points.length > 36 ? "8%" : "16%"}>
          {axes}
          {parts.map((p, k) => (
            <Bar
              key={p.key}
              dataKey={p.key}
              stackId="a"
              fill={p.color}
              stroke="var(--ff-surface)"
              strokeWidth={points.length > 36 ? 0.75 : 1.5}
              radius={k === parts.length - 1 && points.length <= 36 ? [3, 3, 0, 0] : 0}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      )}
    </ChartFrame>
  );
}

/* ---------------------------------------------------------------- 4. Real frente a lo que tocaba */

export function PaidVsExpectedChart({ data }: { data: CreditCharts }) {
  const title = "Lo que pagaste frente a lo que tocaba";
  const pts = data.paidVsExpected.points;
  if (!pts.length) return <Missing title={title} text={data.paidVsExpected.message} />;
  const fm = (v: number | string) => formatMoneyIn(v, data.currency);
  const points = pts.map((p) => ({ month: p.month, expected: num(p.expected), paid: num(p.paid) }));
  const legend: LegendItem[] = [
    { label: "Lo que pagaste (acumulado)", className: "is-term", shape: "line" },
    { label: "Lo que tocaba (cuotas vencidas)", className: "is-base", shape: "dash" },
  ];
  const diff = num(data.paidVsExpected.difference);
  const summary =
    Math.abs(diff) < 0.005
      ? "Vas al día: pagaste justo lo que tocaba."
      : diff > 0
        ? `Vas adelantado: pagaste ${fm(diff)} más de lo que tocaba hasta hoy.`
        : `Vas atrasado: faltan ${fm(-diff)} de lo que tocaba hasta hoy.`;
  return (
    <ChartFrame
      title={title}
      legend={legend}
      ariaLabel={`${title}, acumulado mes a mes. ${summary}`}
      table={
        <table className="ff-mini__table">
          <thead>
            <tr>
              <th scope="col">Mes</th>
              <th scope="col" className="is-num">
                Pagado
              </th>
              <th scope="col" className="is-num">
                Tocaba
              </th>
              <th scope="col" className="is-num">
                Diferencia
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.month}>
                <td className="ff-nowrap">{monthYear(p.month)}</td>
                <td className="is-num">{fm(p.paid)}</td>
                <td className="is-num">{fm(p.expected)}</td>
                <td className="is-num">{fm(p.paid - p.expected)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      footer={<p className="ff-hint">{summary}</p>}
    >
      <LineChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
        <XAxis dataKey="month" tickFormatter={(v: string) => monthYear(v)} tick={AXIS_TICK} axisLine={{ stroke: "var(--ff-line)" }} tickLine={false} minTickGap={24} />
        <YAxis tickFormatter={(v: number) => formatMoneyShort(v, data.currency)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={78} />
        <Tooltip
          cursor={{ stroke: "var(--ff-muted)", strokeWidth: 1 }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0].payload as (typeof points)[number];
            return (
              <Tip
                title={monthYear(p.month)}
                rows={[
                  { ...legend[0], value: fm(p.paid) },
                  { ...legend[1], value: fm(p.expected) },
                ]}
              />
            );
          }}
        />
        <Line type="stepAfter" dataKey="expected" stroke="var(--ff-chart-base)" strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={ACTIVE_DOT} isAnimationActive={false} />
        <Line type="stepAfter" dataKey="paid" stroke="var(--ff-chart-term)" strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} isAnimationActive={false} />
      </LineChart>
    </ChartFrame>
  );
}

/* ---------------------------------------------------------------- 5 y 6. Dos tablas frente a frente */

function TwoLines({
  title,
  points,
  currency,
  today,
  mine,
  reference,
  ariaLabel,
  footer,
}: {
  title: string;
  points: { date: string; mine: number | null; reference: number | null }[];
  currency: string;
  today: string;
  mine: string;
  reference: string;
  ariaLabel: string;
  footer?: ReactNode;
}) {
  const fm = (v: number | string) => formatMoneyIn(v, currency);
  const rows = points.map((p) => ({ ...p, t: dayMs(p.date) }));
  const legend: LegendItem[] = [
    { label: mine, className: "is-term", shape: "line" },
    { label: reference, className: "is-base", shape: "line" },
  ];
  const todayMs = dayMs(today);
  const inRange = rows.length > 1 && todayMs > rows[0].t && todayMs < rows[rows.length - 1].t;
  return (
    <ChartFrame
      title={title}
      legend={legend}
      ariaLabel={ariaLabel}
      table={
        <table className="ff-mini__table">
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              <th scope="col" className="is-num">
                {mine}
              </th>
              <th scope="col" className="is-num">
                {reference}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.date}>
                <td className="ff-nowrap">{shortDate(p.date)}</td>
                <td className="is-num">{p.mine === null ? "—" : fm(p.mine)}</td>
                <td className="is-num">{p.reference === null ? "—" : fm(p.reference)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
      footer={footer}
    >
      <LineChart data={rows} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={["dataMin", "dataMax"]}
          tickFormatter={(v: number) => monthYear(keyOf(v))}
          tick={AXIS_TICK}
          axisLine={{ stroke: "var(--ff-line)" }}
          tickLine={false}
          minTickGap={28}
        />
        <YAxis tickFormatter={(v: number) => formatMoneyShort(v, currency)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={78} />
        {inRange && <ReferenceLine x={todayMs} stroke="var(--ff-muted)" strokeDasharray="2 3" label={{ value: "Hoy", position: "insideTopRight", fill: "var(--ff-muted)", fontSize: 11 }} />}
        <Tooltip
          cursor={{ stroke: "var(--ff-muted)", strokeWidth: 1 }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0].payload as (typeof rows)[number];
            const tip: TipRow[] = [];
            if (p.mine !== null) tip.push({ ...legend[0], value: fm(p.mine) });
            if (p.reference !== null) tip.push({ ...legend[1], value: fm(p.reference) });
            return <Tip title={fullDate(p.date)} rows={tip} />;
          }}
        />
        <Line type="linear" dataKey="reference" stroke="var(--ff-chart-base)" strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} connectNulls isAnimationActive={false} />
        <Line type="linear" dataKey="mine" stroke="var(--ff-chart-term)" strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} connectNulls isAnimationActive={false} />
      </LineChart>
    </ChartFrame>
  );
}

/** 5. Lo que han hecho tus abonos: la tabla de hoy frente a la misma sin abonos. */
export function ExtrasChart({ data }: { data: CreditCharts }) {
  const title = "Lo que han hecho tus abonos";
  const { points, summary, message } = data.extras;
  if (!points?.length || !summary) return <Missing title={title} text={message} />;
  const fm = (v: number | string) => formatMoneyIn(v, data.currency);
  const sooner = summary.installmentsSaved;
  return (
    <TwoLines
      title={title}
      points={points.map((p) => ({ date: p.date, mine: p.withExtras === null ? null : num(p.withExtras), reference: p.withoutExtras === null ? null : num(p.withoutExtras) }))}
      currency={data.currency}
      today={data.today}
      mine="Con tus abonos"
      reference="Sin abonos"
      ariaLabel={`${title}: el saldo con tus abonos frente al mismo crédito sin ellos.`}
      footer={
        <dl className="ff-chart__facts">
          <div>
            <dt>Abonaste</dt>
            <dd>{fm(summary.totalExtra)}</dd>
          </div>
          <div>
            <dt>Te ahorras (estimado)</dt>
            <dd>{fm(summary.interestSaved)}</dd>
          </div>
          <div>
            <dt>Cuotas menos</dt>
            <dd>{sooner}</dd>
          </div>
          <div>
            <dt>Terminas</dt>
            <dd>
              {summary.endWith ? fullDate(summary.endWith) : "—"}
              {summary.endWithout && summary.endWith !== summary.endWithout ? <span className="ff-hint"> (sin abonos: {fullDate(summary.endWithout)})</span> : null}
            </dd>
          </div>
        </dl>
      }
    />
  );
}

/** 6. El plan original frente al de hoy. */
export function PlansChart({ data }: { data: CreditCharts }) {
  const title = "Plan original frente al de hoy";
  const { points, message, original, current } = data.plans;
  const fm = (v: number | string | null) => (v === null ? "—" : formatMoneyIn(v, data.currency));
  const facts =
    original && current ? (
      <div className="ff-chart__table">
        <table className="ff-mini__table">
          <thead>
            <tr>
              <th scope="col" />
              <th scope="col" className="is-num">
                Original (versión {original.version})
              </th>
              <th scope="col" className="is-num">
                Hoy (versión {current.version})
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Termina</th>
              <td className="is-num">{original.endDate ? shortDate(original.endDate) : "—"}</td>
              <td className="is-num">{current.endDate ? shortDate(current.endDate) : "—"}</td>
            </tr>
            <tr>
              <th scope="row">Cuotas</th>
              <td className="is-num">{original.periods}</td>
              <td className="is-num">{current.periods}</td>
            </tr>
            <tr>
              <th scope="row">Cuota de siempre</th>
              <td className="is-num">{fm(original.payment)}</td>
              <td className="is-num">{fm(current.payment)}</td>
            </tr>
            <tr>
              <th scope="row">Intereses</th>
              <td className="is-num">{fm(original.totalInterest)}</td>
              <td className="is-num">{fm(current.totalInterest)}</td>
            </tr>
            <tr>
              <th scope="row">Costo total</th>
              <td className="is-num">{fm(original.totalCost)}</td>
              <td className="is-num">{fm(current.totalCost)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    ) : null;
  if (!points?.length)
    return (
      <div className="ff-chart ff-chart--missing">
        <span className="ff-chart__title">{title}</span>
        <p className="ff-hint">{message ?? "Todavía no hay un plan para comparar."}</p>
      </div>
    );
  return (
    <TwoLines
      title={title}
      points={points.map((p) => ({ date: p.date, mine: p.current === null ? null : num(p.current), reference: p.original === null ? null : num(p.original) }))}
      currency={data.currency}
      today={data.today}
      mine="El plan de hoy"
      reference="El plan original"
      ariaLabel={`${title}: el saldo según las condiciones del principio frente a las de hoy.`}
      footer={
        <>
          {message && <p className="ff-hint">{message}</p>}
          {facts}
        </>
      }
    />
  );
}

/** Los supuestos de las gráficas, plegados. */
export function ChartAssumptions({ data }: { data: CreditCharts }) {
  if (!data.assumptions.length) return null;
  return (
    <details className="ff-assumptions">
      <summary>Cómo se calculan estas gráficas{data.estimated ? " (lo que viene es estimado)" : ""}</summary>
      <ul>
        {data.assumptions.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </details>
  );
}
