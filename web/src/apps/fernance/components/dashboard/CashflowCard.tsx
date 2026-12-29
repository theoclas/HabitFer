import { Segmented } from "antd";
import { useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { monthShort } from "../../balance";
import { CASH_OUT, cashIn, cashRows } from "../../dashboard";
import { formatMoney, formatMoneyShort, monthLong, monthYear } from "../../money";
import type { CashMonth, CreditsDashboard } from "../../types";
import { AXIS_TICK, ChartFrame, Tip, type LegendItem, type TipRow } from "../credit/CreditCharts";
import { FfHelp } from "../FfHelp";

const BASE = "/app/fernance";
const FIXED_LINK = `${BASE}/plan?tab=fijos`;
const pct = (v: string) => `${Number(v).toFixed(1).replace(".", ",").replace(",0", "")} %`;

/** El compromiso del mes: lo obligatorio, lo que planeas de más, lo pagado, lo que falta y qué parte de tu ingreso es. */
export function CommitmentCard({ d }: { d: CreditsDashboard }) {
  const [i, setI] = useState(0);
  const c = d.commitment[i] ?? d.commitment[0];
  if (!c) return null;
  const has = (v: string) => Number(v) > 0;
  // Los abonos que ya hiciste este mes salen de los movimientos (no son de ninguna cuota).
  const extraDone = d.cashflow.months.find((m) => m.month === c.month)?.real?.extraPayments ?? 0;
  const tiles = [
    { label: "Cuotas mínimas", value: formatMoney(c.minimum), sub: has(c.overdue) ? `Y vencido de antes: ${formatMoney(c.overdue)}` : "Lo obligatorio del mes" },
    { label: "Pagos planificados", value: formatMoney(c.planned), sub: "Con tus planes de pago" },
    { label: "Abonos adicionales", value: formatMoney(c.additional), sub: "Lo que planeas de más; ya va en lo planificado" },
    { label: "Pagos extraordinarios", value: formatMoney(c.oneTime), sub: "Abonos de una sola vez" },
    { label: "Pagos realizados", value: formatMoney(c.alreadyPaid), sub: extraDone > 0 ? `De las cuotas del mes; aparte, abonos: ${formatMoney(extraDone)}` : "De las cuotas de este mes" },
    { label: "Falta por pagar", value: formatMoney(c.left), sub: has(c.overdue) ? "Con lo vencido y tus abonos" : "Con tus abonos" },
  ];
  return (
    <section className="ff-card ff-cdash" id="ff-dash-mes" tabIndex={-1} aria-labelledby="ff-commit-title">
      <div className="ff-cdash__head">
        <h2 id="ff-commit-title" className="ff-section-title">
          Tu compromiso de {monthLong(c.month)}
        </h2>
        <Segmented
          size="small"
          aria-label="Qué mes ver"
          value={i}
          onChange={(v) => setI(Number(v))}
          options={d.commitment.map((_, k) => ({ value: k, label: k === 0 ? "Este mes" : "El próximo" }))}
        />
      </div>
      <div className="ff-tiles ff-cdash__tiles">
        {tiles.map((t) => (
          <div key={t.label} className="ff-tile">
            <span className="ff-tile__label">{t.label}</span>
            <span className="ff-tile__value">{t.value}</span>
            <span className="ff-tile__sub">{t.sub}</span>
          </div>
        ))}
      </div>
      {c.income && c.requiredPct !== null ? (
        <div className="ff-cdash__income">
          <div>
            <span className="ff-help-label">
              Ingresos comprometidos <FfHelp term="compromisoIngresos" />
            </span>
            <b>{pct(c.requiredPct)}</b>
            <span className="ff-hint">
              En lo obligatorio{c.paymentPct !== null && c.paymentPct !== c.requiredPct ? `; ${pct(c.paymentPct)} con todo lo que piensas pagar` : ""}. Tu ingreso de cada mes: {formatMoney(c.income)}.
            </span>
          </div>
          {c.freeMoney !== null && (
            <div>
              <span className="ff-help-label">
                Te queda después de pagar <FfHelp term="dineroLibre" />
              </span>
              <b className={Number(c.freeMoney) < 0 ? "is-short" : undefined}>{formatMoney(c.freeMoney)}</b>
              <span className="ff-hint">{Number(c.freeMoney) < 0 ? "Te falta plata este mes. " : ""}Estimado, sin ingresos extraordinarios.</span>
            </div>
          )}
        </div>
      ) : (
        <p className="ff-note ff-note--info">
          En {monthLong(c.month)} no hay un ingreso de cada mes anotado: sin él no se puede saber qué parte se va en deudas ni cuánto te queda. <Link to={FIXED_LINK}>Escribirlo en tus fijos</Link>
        </p>
      )}
    </section>
  );
}

const KIND_TEXT: Record<CashMonth["kind"], string> = { REAL: "real", CURRENT: "real + lo que falta", PROJECTED: "proyectado" };
const FREE_ITEM: LegendItem = { label: "Dinero libre", className: "is-ink", shape: "line" };
const IN_ITEM: LegendItem = { label: "Ingresos", className: "is-cash-in", shape: "box" };

function tipRows(m: CashMonth): TipRow[] {
  const t = m.total;
  const rows: TipRow[] = [{ ...IN_ITEM, value: formatMoney(t.income) }];
  if (t.extraIncome > 0) rows.push({ ...IN_ITEM, label: "Ingresos extraordinarios", value: formatMoney(t.extraIncome) });
  if (t.fromSavings > 0) rows.push({ ...IN_ITEM, label: "De tus ahorros", value: formatMoney(t.fromSavings) });
  for (const c of CASH_OUT) if (t[c.key] > 0) rows.push({ label: c.label, className: c.className, shape: "box", value: formatMoney(t[c.key]) });
  return rows;
}
const freeText = (m: CashMonth) => (m.free === null ? "Falta tu ingreso" : formatMoney(m.free));

/** Flujo de caja mes a mes: a la izquierda lo que entra, a la derecha lo que sale, y la línea de lo que queda libre. */
export function CashflowCard({ d }: { d: CreditsDashboard }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const { months, missingIncome, hasCards } = d.cashflow;
  const rows = useMemo(() => cashRows(months), [months]);
  const byMonth = useMemo(() => new Map(months.map((m) => [m.month, m])), [months]);
  const hatch = (key: string) => `ff-hatch-${uid}-${key}`;
  const fills = [{ key: "in", color: "var(--ff-bal-in)" }, ...CASH_OUT];
  const legend: LegendItem[] = [IN_ITEM, ...CASH_OUT.map((c): LegendItem => ({ label: c.label, className: c.className, shape: "box" })), FREE_ITEM, { label: "Rayado: proyectado", className: "is-hatched", shape: "box" }];
  const bar = { maxBarSize: 18, isAnimationActive: false, stroke: "var(--ff-surface)", strokeWidth: 1 } as const;
  const extras = months.some((m) => m.total.extraIncome > 0);
  const savings = months.some((m) => m.total.fromSavings > 0);

  return (
    <section className="ff-card ff-cdash" id="ff-dash-caja" tabIndex={-1} aria-labelledby="ff-cash-title">
      <h2 id="ff-cash-title" className="ff-section-title">
        Tu flujo de caja <FfHelp term="dineroLibre" />
      </h2>
      {missingIncome && (
        <p className="ff-note ff-note--info">
          No tienes un ingreso de cada mes anotado: en los meses que vienen solo se ve lo que sale. <Link to={FIXED_LINK}>Escribirlo en tus fijos</Link>
        </p>
      )}
      <ChartFrame
        title="Lo que entra y lo que sale cada mes"
        legend={legend}
        ariaLabel={`Flujo de caja de ${monthLong(months[0].month)} a ${monthLong(months[months.length - 1].month)}: ingresos, gastos, responsabilidades, cuotas, abonos, ahorro y dinero libre.`}
        table={
          <table className="ff-mini__table">
            <thead>
              <tr>
                <th scope="col">Mes</th>
                <th scope="col" className="is-num">
                  Ingresos
                </th>
                {extras && (
                  <th scope="col" className="is-num">
                    Extraordinarios
                  </th>
                )}
                {savings && (
                  <th scope="col" className="is-num">
                    De tus ahorros
                  </th>
                )}
                {CASH_OUT.map((c) => (
                  <th key={c.key} scope="col" className="is-num">
                    {c.label}
                  </th>
                ))}
                <th scope="col" className="is-num">
                  Dinero libre
                </th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month}>
                  <th scope="row" className="ff-nowrap">
                    {monthYear(m.month)} <span className="ff-hint">({KIND_TEXT[m.kind]})</span>
                  </th>
                  <td className="is-num">{formatMoney(m.total.income)}</td>
                  {extras && <td className="is-num">{formatMoney(m.total.extraIncome)}</td>}
                  {savings && <td className="is-num">{formatMoney(m.total.fromSavings)}</td>}
                  {CASH_OUT.map((c) => (
                    <td key={c.key} className="is-num">
                      {formatMoney(m.total[c.key])}
                    </td>
                  ))}
                  <td className="is-num">{freeText(m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        }
        footer={
          <p className="ff-hint">
            Lo que ya pasó sale de tus movimientos; lo que viene, de tus fijos y tus planes de pago.
            {hasCards ? " Comprar con una tarjeta no saca plata ese día: cuenta cuando la pagas, dentro de las cuotas." : ""}
          </p>
        }
      >
        <ComposedChart data={rows} margin={{ top: 12, right: 8, left: 0, bottom: 0 }} barGap={1} barCategoryGap="18%">
          <defs>
            {fills.map((f) => (
              <pattern key={f.key} id={hatch(f.key)} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width="5" height="5" style={{ fill: f.color }} />
                <rect width="2" height="5" style={{ fill: "var(--ff-bal-hatch)" }} />
              </pattern>
            ))}
          </defs>
          <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
          <XAxis dataKey="month" tickFormatter={(m: string) => monthShort(m)} tick={AXIS_TICK} axisLine={{ stroke: "var(--ff-line)" }} tickLine={false} minTickGap={2} />
          <YAxis tickFormatter={(v: number) => formatMoneyShort(v)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={64} />
          <ReferenceLine y={0} stroke="var(--ff-muted)" />
          <Tooltip
            cursor={{ fill: "var(--ff-sunk)", opacity: 0.6 }}
            content={({ active, payload }) => {
              const m = active && payload?.length ? byMonth.get((payload[0].payload as { month: string }).month) : undefined;
              if (!m) return null;
              return <Tip title={`${monthLong(m.month)} (${KIND_TEXT[m.kind]})`} rows={tipRows(m)} total={`Dinero libre: ${freeText(m)}`} />;
            }}
          />
          <Bar dataKey="inR" stackId="in" fill="var(--ff-bal-in)" {...bar} />
          <Bar dataKey="inP" stackId="in" fill={`url(#${hatch("in")})`} {...bar} />
          {CASH_OUT.flatMap((c) => [
            <Bar key={`${c.key}R`} dataKey={`${c.key}R`} stackId="out" fill={c.color} {...bar} />,
            <Bar key={`${c.key}P`} dataKey={`${c.key}P`} stackId="out" fill={`url(#${hatch(c.key)})`} {...bar} />,
          ])}
          <Line dataKey="freeP" stroke="var(--ff-ink)" strokeWidth={2} strokeDasharray="5 4" dot={{ r: 3, fill: "var(--ff-surface)", stroke: "var(--ff-ink)", strokeDasharray: "0" }} isAnimationActive={false} connectNulls={false} />
          <Line dataKey="freeR" stroke="var(--ff-ink)" strokeWidth={2} dot={{ r: 3, fill: "var(--ff-ink)", stroke: "var(--ff-surface)" }} isAnimationActive={false} connectNulls={false} />
        </ComposedChart>
      </ChartFrame>
      {months.some((m) => m.kind === "CURRENT" && cashIn(m.projected) + CASH_OUT.reduce((s, c) => s + (m.projected?.[c.key] ?? 0), 0) > 0) && (
        <p className="ff-hint">En el mes de hoy, lo sólido ya se movió y lo rayado es lo que falta.</p>
      )}
    </section>
  );
}
