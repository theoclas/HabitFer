import { Button, DatePicker } from "antd";
import dayjs from "dayjs";
import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { simulateExtraPayment } from "../../api";
import { useCurrency, useMoneyFormat } from "../../context/CurrencyContext";
import { formatMoneyShort, fullDate, monthYear, toAmount } from "../../money";
import type { ExtraComparison, ScenarioMetrics } from "../../types";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";
import { Field } from "./Field";
import { Assumptions, EngineNote } from "./SolvePreview";
import { useLiveApi } from "./useLiveApi";

/** `from`: el día en que empiezan las condiciones vigentes (un abono no se puede simular antes). */
type Props = {
  creditId: string;
  today: string;
  from: string | null;
  /** Si ya lo hiciste: abre «Registrar pago» con ese abono (solo hoy o antes: un pago no puede ser futuro). */
  onRegister?: (amount: number, date: string) => void;
};

/** Las tres líneas: sin abono (gris de contexto), reducir plazo (esmeralda) y reducir cuota (oro). */
const SERIES = [
  { key: "before", label: "Sin abono", className: "is-base" },
  { key: "term", label: "Reducir plazo", className: "is-term" },
  { key: "cuota", label: "Reducir cuota", className: "is-cuota" },
] as const;
type SeriesKey = (typeof SERIES)[number]["key"];
type Point = { date: string } & Partial<Record<SeriesKey, number>>;

function chartPoints(c: ExtraComparison): Point[] {
  const map = new Map<string, Point>();
  const add = (key: SeriesKey, list: { date: string; balance: string }[] | undefined) => {
    for (const b of list ?? []) {
      const p = map.get(b.date) ?? { date: b.date };
      p[key] = toAmount(b.balance) ?? 0;
      map.set(b.date, p);
    }
  };
  add("before", c.before.balances);
  add("term", c.reduceTerm?.balances);
  add("cuota", c.reduceInstallment?.balances);
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function ChartTip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  const formatMoney = useMoneyFormat();
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="ff-tip">
      <b>{fullDate(p.date)}</b>
      {SERIES.map((s) =>
        p[s.key] === undefined ? null : (
          <span key={s.key} className="ff-tip__row">
            <i className={`ff-legend__line ${s.className}`} aria-hidden="true" />
            {s.label}: {formatMoney(p[s.key])}
          </span>
        ),
      )}
    </div>
  );
}

function metricRows(c: ExtraComparison, formatMoney: (v: string | number | null | undefined) => string) {
  const b = c.before;
  const t = c.reduceTerm;
  const q = c.reduceInstallment;
  const money = (s: ScenarioMetrics | null, pick: (m: ScenarioMetrics) => string) => (s ? formatMoney(pick(s)) : "—");
  // Reducir plazo: la cuota completa queda libre desde que terminas. Reducir cuota: lo que baja cada mes, desde ya.
  const relief = (s: typeof t) => {
    if (!s) return "—";
    if (s.freeFrom) return `${formatMoney(b.nextInstallment)} al mes desde ${monthYear(s.freeFrom)}`;
    return (toAmount(s.monthlyRelief) ?? 0) > 0 ? `${formatMoney(s.monthlyRelief)} al mes` : "—";
  };
  const charges = [b, t, q].some((s) => s && (toAmount(s.futureCharges) ?? 0) > 0);
  return [
    { label: "Capital pendiente", help: "capital" as const, values: [money(b, (m) => m.principalOutstanding), money(t, (m) => m.principalOutstanding), money(q, (m) => m.principalOutstanding)] },
    { label: "Cuota", values: [money(b, (m) => m.nextInstallment), money(t, (m) => m.nextInstallment), money(q, (m) => m.nextInstallment)] },
    { label: "Intereses futuros", help: "intereses" as const, values: [money(b, (m) => m.futureInterest), money(t, (m) => m.futureInterest), money(q, (m) => m.futureInterest)] },
    ...(charges
      ? [{ label: "Seguros y cargos futuros", values: [money(b, (m) => m.futureCharges), money(t, (m) => m.futureCharges), money(q, (m) => m.futureCharges)] }]
      : []),
    { label: "Cuotas pendientes", values: [String(b.remainingInstallments), t ? String(t.remainingInstallments) : "—", q ? String(q.remainingInstallments) : "—"] },
    {
      label: "Fecha de fin",
      values: [b.endDate ? fullDate(b.endDate) : "—", t?.endDate ? fullDate(t.endDate) : "—", q?.endDate ? fullDate(q.endDate) : "—"],
    },
    { label: "Total futuro", values: [money(b, (m) => m.futureTotal), money(t, (m) => m.futureTotal), money(q, (m) => m.futureTotal)] },
    { label: charges ? "Intereses y seguros ahorrados" : "Intereses ahorrados", values: ["—", t ? formatMoney(t.interestSaved) : "—", q ? formatMoney(q.interestSaved) : "—"], strong: true },
    { label: "Liquidez recuperada", values: ["—", relief(t), relief(q)] },
  ];
}

/** ¿Qué pasa si abono? Antes, reducir el plazo y reducir la cuota, lado a lado. No guarda nada. */
export function ExtraPaymentSimulator({ creditId, today, from, onRegister }: Props) {
  const currency = useCurrency();
  const formatMoney = useMoneyFormat();
  const minDate = from && from > today ? from : today;
  const [amount, setAmount] = useState<number | null>(null);
  const [picked, setDate] = useState(minDate);
  const date = picked < minDate ? minDate : picked;
  const [showTable, setShowTable] = useState(false);
  const fetcher = useMemo(() => (p: { date: string; amount: number }, signal: AbortSignal) => simulateExtraPayment(creditId, p, signal), [creditId]);
  const live = useLiveApi(amount && amount > 0 ? { date, amount } : null, fetcher, 450);
  const c = live.data && amount ? live.data : null;
  const points = useMemo(() => (c ? chartPoints(c) : []), [c]);

  const better =
    c?.reduceTerm && c.reduceInstallment
      ? (toAmount(c.reduceTerm.interestSaved) ?? 0) >= (toAmount(c.reduceInstallment.interestSaved) ?? 0)
        ? "Reducir el plazo te ahorra más intereses; reducir la cuota te deja más plata libre cada mes."
        : "Con estos datos, reducir la cuota ahorra más intereses."
      : null;

  return (
    <div className="ff-sim">
      <div className="ff-grid2">
        <Field id="sim-amount" label="¿Cuánto abonarías?" help="abono">
          <MoneyInput cents id="sim-amount" value={amount ?? undefined} onChange={(v) => setAmount(v ?? null)} />
        </Field>
        <Field id="sim-date" label="¿Cuándo?">
          <DatePicker
            id="sim-date"
            format="D MMM YYYY"
            allowClear={false}
            style={{ width: "100%" }}
            value={dayjs(date)}
            disabledDate={(d) => d.format("YYYY-MM-DD") < minDate}
            onChange={(d) => d && setDate(d.format("YYYY-MM-DD"))}
          />
        </Field>
      </div>
      <p className="ff-hint">
        Es una simulación: no guarda nada ni cambia tu crédito.
        {minDate > today ? ` Las condiciones vigentes empiezan el ${fullDate(minDate)}: el abono se simula desde ese día.` : ""}
      </p>

      {!amount && <p className="ff-hint">Escribe un monto para ver cuánto ahorras y cuándo terminas.</p>}
      {live.error && (
        <p className="ff-note ff-note--error" role="alert">
          {live.error}
        </p>
      )}
      {amount && live.loading && !c && <p className="ff-hint">Calculando…</p>}

      {c && (
        <div className={live.loading ? "is-loading" : undefined} aria-busy={live.loading}>
          {c.coversPayoff ? (
            <p className="ff-note ff-note--info">
              Con {formatMoney(c.amount)} cancelas todo el crédito el {fullDate(c.date)} (necesitas {formatMoney(c.payoffAmount)}) y te ahorras{" "}
              {formatMoney(c.payoff.interestSaved)} en intereses.
            </p>
          ) : (
            <p className="ff-hint">
              Para cancelar todo el {fullDate(c.date)} necesitarías {formatMoney(c.payoffAmount)}.
            </p>
          )}

          {!c.coversPayoff && (
            <>
              <p className="ff-hint ff-compare__swipe">Desliza la tabla a los lados para ver «Reducir plazo» y «Reducir cuota».</p>
              <div className="ff-compare" role="region" aria-label="Comparación del abono">
                <table className="ff-compare__table ff-compare__table--3">
                  <thead>
                    <tr>
                      <th scope="col">
                        <span className="ff-sr">Dato</span>
                      </th>
                      <th scope="col">Sin abono</th>
                      <th scope="col">
                        <span className="ff-help-label">
                          Reducir plazo <FfHelp term="reducirPlazo" />
                        </span>
                      </th>
                      <th scope="col">
                        <span className="ff-help-label">
                          Reducir cuota <FfHelp term="reducirCuota" />
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {metricRows(c, formatMoney).map((r) => (
                      <tr key={r.label} className={r.strong ? "is-strong" : undefined}>
                        <th scope="row">{r.label}</th>
                        {r.values.map((v, k) => (
                          <td key={k}>{v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {better && !c.coversPayoff && <p className="ff-hint">{better}</p>}
          {onRegister && amount && date <= today && (
            <div className="ff-cta">
              <p>
                <strong>¿Ya hiciste este abono?</strong> Regístralo: baja el saldo de tu cuenta, la deuda y las cuotas que faltan.
              </p>
              <Button type="primary" onClick={() => onRegister(amount, date)}>
                Registrar este abono
              </Button>
            </div>
          )}

          {points.length > 1 && (
            <figure className="ff-chart">
              <figcaption className="ff-chart__head">
                <span className="ff-chart__title">Lo que debes con el tiempo</span>
                <button type="button" className="ff-linkbtn" aria-expanded={showTable} onClick={() => setShowTable((s) => !s)}>
                  {showTable ? "Ver gráfica" : "Ver tabla"}
                </button>
              </figcaption>
              {!showTable && (
                <ul className="ff-legend">
                  {SERIES.map((s) => (
                    <li key={s.key}>
                      <i className={`ff-legend__line ${s.className}`} aria-hidden="true" />
                      {s.label}
                    </li>
                  ))}
                </ul>
              )}
              {showTable ? (
                <div className="ff-chart__table" role="region" aria-label="Saldo por fecha" tabIndex={0}>
                  <table className="ff-mini__table">
                    <thead>
                      <tr>
                        <th scope="col">Fecha</th>
                        {SERIES.map((s) => (
                          <th key={s.key} scope="col" className="is-num">
                            {s.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {points.map((p) => (
                        <tr key={p.date}>
                          <td className="ff-nowrap">{fullDate(p.date)}</td>
                          {SERIES.map((s) => (
                            <td key={s.key} className="is-num">
                              {p[s.key] === undefined ? "—" : formatMoney(p[s.key])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="ff-chart__plot" role="img" aria-label="Saldo de la deuda en el tiempo: sin abono, reduciendo el plazo y reduciendo la cuota. Usa «Ver tabla» para ver los valores.">
                  <ResponsiveContainer>
                    <LineChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(v: string) => monthYear(v)}
                        tick={{ fill: "var(--ff-muted)", fontSize: 11 }}
                        axisLine={{ stroke: "var(--ff-line)" }}
                        tickLine={false}
                        minTickGap={28}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        tickFormatter={(v: number) => formatMoneyShort(v, currency)}
                        tick={{ fill: "var(--ff-muted)", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                        width={78}
                      />
                      <Tooltip content={<ChartTip />} cursor={{ stroke: "var(--ff-muted)", strokeWidth: 1 }} />
                      <Line type="linear" dataKey="before" name="Sin abono" stroke="var(--ff-chart-base)" strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: "var(--ff-surface)", strokeWidth: 2 }} isAnimationActive={false} />
                      <Line type="linear" dataKey="cuota" name="Reducir cuota" stroke="var(--ff-chart-cuota)" strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: "var(--ff-surface)", strokeWidth: 2 }} isAnimationActive={false} />
                      <Line type="linear" dataKey="term" name="Reducir plazo" stroke="var(--ff-chart-term)" strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: "var(--ff-surface)", strokeWidth: 2 }} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </figure>
          )}

          {c.messages.map((m, k) => (
            <EngineNote key={`${m.code}-${k}`} m={m} />
          ))}
          <Assumptions items={c.assumptions} />
        </div>
      )}
    </div>
  );
}
