import { DatePicker, Segmented, Skeleton } from "antd";
import dayjs from "dayjs";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { fetchEvolution } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { EVOLUTION_METRICS, SCENARIO_LABELS, earlierText, evolutionRows, type EvolutionMetric } from "../../dashboard";
import { formatMoney, formatMoneyShort, fullDate, monthYear, shortDate } from "../../money";
import type { EvolutionPayload, EvolutionResponse, EvolutionScenario, EvolutionScenarioKey, StrategyMethod } from "../../types";
import { ACTIVE_DOT, AXIS_TICK, ChartFrame, Tip, type LegendItem } from "../credit/CreditCharts";
import { Field } from "../credit/Field";
import { useLiveApi } from "../credit/useLiveApi";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";

const BASE = "/app/fernance";
const SERIES: { key: EvolutionScenarioKey; item: LegendItem; color: string }[] = [
  { key: "CONTRACT", item: { label: SCENARIO_LABELS.CONTRACT, className: "is-base", shape: "line" }, color: "var(--ff-chart-base)" },
  { key: "PLAN", item: { label: SCENARIO_LABELS.PLAN, className: "is-plan", shape: "line" }, color: "var(--ff-chart-plan)" },
  { key: "EXTRA", item: { label: SCENARIO_LABELS.EXTRA, className: "is-term", shape: "line" }, color: "var(--ff-chart-term)" },
];
const HEAD_HINT: Record<EvolutionScenarioKey, string> = {
  CONTRACT: "Lo obligatorio, nada más",
  PLAN: "Lo que ya planeaste",
  EXTRA: "Más las cuotas que se liberan",
};

type Live = { body: EvolutionPayload; v: number };
const fetcher = (p: Live, signal: AbortSignal) => fetchEvolution(p.body, signal);

function savedCell(s: EvolutionScenario): string {
  if (s.key === "CONTRACT") return "—";
  if (s.saved === null) return "Sin dato";
  const n = Number(s.saved);
  return n > 0 ? formatMoney(n) : n < 0 ? `Pagas ${formatMoney(-n)} más` : "—";
}

function compareRows(list: EvolutionScenario[]) {
  const charges = list.some((s) => Number(s.totalCharges) > 0);
  return [
    { label: "Sin deudas el", value: (s: EvolutionScenario) => (s.debtFreeDate ? fullDate(s.debtFreeDate) : "No termina") },
    { label: "Total por pagar", value: (s: EvolutionScenario) => formatMoney(s.totalPaid) },
    { label: "Intereses", value: (s: EvolutionScenario) => formatMoney(s.totalInterest) },
    ...(charges ? [{ label: "Seguros y cargos", value: (s: EvolutionScenario) => formatMoney(s.totalCharges) }] : []),
    { label: "Abonos aparte de las cuotas", value: (s: EvolutionScenario) => formatMoney(s.voluntary) },
    { label: "Terminas", value: (s: EvolutionScenario) => earlierText(s.monthsEarlier) || "—" },
    { label: "Ahorro potencial", value: savedCell, strong: true },
  ];
}

/** «¿Cuál atacar primero?»: las estrategias con la misma plata, y la que se usa en «Con abonos». */
function AttackFirst({ e, onPick }: { e: NonNullable<EvolutionResponse["evolution"]>; onPick: (m: StrategyMethod) => void }) {
  if (e.debts.length < 2) return null;
  const now = e.strategies.find((s) => s.method === e.method);
  return (
    <div className="ff-attack">
      <h3 className="ff-attack__title">¿Cuál deuda atacar primero?</h3>
      {now?.first && (
        <p className="ff-attack__first">
          Primero <b>«{now.first.name}»</b> <span className="ff-hint">({now.name.toLowerCase()})</span>
        </p>
      )}
      {now && now.explanation.length > 0 && (
        <ul className="ff-compare__notes">
          {now.explanation.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      <div className="ff-attack__list" role="group" aria-label="Estrategias">
        {e.strategies.map((s) => (
          <button key={s.method} type="button" aria-pressed={s.method === e.method} onClick={() => onPick(s.method)}>
            <span className="ff-attack__name">
              {s.name}
              {s.method === e.recommended ? <span className="ff-chip">Menos intereses</span> : null}
            </span>
            <span>{s.first ? `Primero «${s.first.name}»` : "—"}</span>
            <span className="ff-hint">
              {s.debtFreeDate ? `Termina en ${monthYear(s.debtFreeDate)}` : "No termina"}
              {Number(s.interestSaved) > 0 ? ` · ahorra ${formatMoney(s.interestSaved)} frente a tu plan` : ""}
            </span>
          </button>
        ))}
      </div>
      <p className="ff-hint">
        Todas usan la misma plata: cambia a qué deuda va primero lo de más. <Link to={`${BASE}/plan?tab=planes`}>Guardar una estrategia o armar un plan</Link>
      </p>
    </div>
  );
}

/** Cómo baja la deuda en tres escenarios, con los abonos que quieras probar. Es una proyección: no guarda ni mueve nada. */
export function DebtEvolutionCard() {
  const { dataVersion } = useFinanceContext();
  const [extra, setExtra] = useState<number | null | undefined>(undefined);
  const [lump, setLump] = useState<number | null>(null);
  const [lumpDate, setLumpDate] = useState<string | null>(null);
  const [method, setMethod] = useState<StrategyMethod | undefined>(undefined);
  const [metric, setMetric] = useState<EvolutionMetric>("principal");
  const todayLocal = dayjs().format("YYYY-MM-DD");
  const date = lumpDate && lumpDate >= todayLocal ? lumpDate : todayLocal;

  const live = useLiveApi<Live, EvolutionResponse>(
    useMemo(() => {
      const body: EvolutionPayload = {};
      if (extra !== undefined) body.extraMonthly = extra ?? 0;
      if (method) body.method = method;
      if (lump && lump > 0) body.lumpSums = [{ date, amount: lump }];
      return { body, v: dataVersion };
    }, [extra, method, lump, date, dataVersion]),
    fetcher,
    350,
  );
  const data = live.data;
  const e = data?.evolution ?? null;
  const rows = useMemo(() => (e ? evolutionRows(e.scenarios, metric) : []), [e, metric]);
  const m = EVOLUTION_METRICS.find((x) => x.key === metric)!;
  const best = e?.scenarios.find((s) => s.key === "EXTRA");
  /** ¿Hay un abono escrito (o guardado en tu estrategia)? */
  const tried = Boolean(data && (data.extraMonthly > 0 || data.lumpSums.length > 0));
  const savesSomething = best?.saved != null && Number(best.saved) > 0;

  return (
    <section className="ff-card ff-cdash" id="ff-dash-evolucion" tabIndex={-1} aria-labelledby="ff-evo-title">
      <h2 id="ff-evo-title" className="ff-section-title">
        Cómo baja tu deuda
      </h2>
      {live.error && (
        <p className="ff-note ff-note--error" role="alert">
          {live.error}
        </p>
      )}
      {!data && !live.error && <Skeleton active paragraph={{ rows: 6 }} />}
      {data && !e && <p className="ff-hint">No hay deudas con cuotas para proyectar.</p>}
      {data && e && (
        <>
          <div className="ff-cdash__inputs">
            <Field id="evo-extra" label="Abonar de más cada mes" help="abono">
              <MoneyInput id="evo-extra" allowZero value={extra === undefined ? data.extraMonthly : (extra ?? undefined)} onChange={(v) => setExtra(v ?? null)} />
            </Field>
            <Field id="evo-lump" label="Abonar una sola vez">
              <MoneyInput id="evo-lump" allowZero placeholder="Una prima, por ejemplo" value={lump ?? undefined} onChange={(v) => setLump(v ?? null)} />
            </Field>
            {lump ? (
            <Field id="evo-date" label="¿Cuándo?">
              <DatePicker
                id="evo-date"
                format="D MMM YYYY"
                allowClear={false}
                style={{ width: "100%" }}
                value={dayjs(date)}
                disabledDate={(d) => d.format("YYYY-MM-DD") < todayLocal}
                onChange={(d) => d && setLumpDate(d.format("YYYY-MM-DD"))}
              />
            </Field>
            ) : null}
          </div>
          <div className={live.loading ? "ff-cdash__live is-loading" : "ff-cdash__live"} aria-busy={live.loading}>
            {best && (
              <p className="ff-cdash__lead" aria-live="polite">
                {savesSomething ? (
                  <>
                    {tried ? "Con esos abonos" : "Si las cuotas que se liberan pasan a la siguiente deuda,"} te ahorras <b>{formatMoney(best.saved)}</b> frente a pagar solo las cuotas
                    {earlierText(best.monthsEarlier) ? (
                      <>
                        {" "}
                        y terminas <b>{earlierText(best.monthsEarlier)}</b>
                      </>
                    ) : null}
                    .
                  </>
                ) : best.debtFreeDate ? (
                  <>
                    Terminas en <b>{monthYear(best.debtFreeDate)}</b>. Escribe un abono para ver cuánto te ahorras.
                  </>
                ) : (
                  <>
                    Con lo que está anotado no se sabe cuándo terminas {best.unfinished.map((n) => `«${n}»`).join(", ")}. Escribe un abono o su pago planeado.
                  </>
                )}
              </p>
            )}
            <Segmented
              block
              aria-label="Qué ver en la gráfica"
              value={metric}
              onChange={(v) => setMetric(v as EvolutionMetric)}
              options={EVOLUTION_METRICS.map((x) => ({ value: x.key, label: x.label }))}
            />
            <ChartFrame
              title={`${m.title} (proyectado)`}
              legend={SERIES.map((s) => s.item)}
              ariaLabel={`${m.title} mes a mes en tres escenarios.`}
              table={
                <table className="ff-mini__table">
                  <thead>
                    <tr>
                      <th scope="col">Fecha</th>
                      {SERIES.map((s) => (
                        <th key={s.key} scope="col" className="is-num">
                          {s.item.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.date}>
                        <th scope="row" className="ff-nowrap">
                          {r.date === data.today ? "Hoy" : shortDate(r.date)}
                        </th>
                        {SERIES.map((s) => (
                          <td key={s.key} className="is-num">
                            {formatMoney(r[s.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              }
            >
              <LineChart data={rows} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
                <XAxis dataKey="date" tickFormatter={(v: string) => monthYear(v)} tick={AXIS_TICK} axisLine={{ stroke: "var(--ff-line)" }} tickLine={false} minTickGap={28} />
                <YAxis tickFormatter={(v: number) => formatMoneyShort(v)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={64} />
                <Tooltip
                  cursor={{ stroke: "var(--ff-muted)", strokeWidth: 1 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const r = payload[0].payload as (typeof rows)[number];
                    return <Tip title={r.date === data.today ? "Hoy" : fullDate(r.date)} rows={SERIES.map((s) => ({ ...s.item, value: formatMoney(r[s.key]) }))} />;
                  }}
                />
                {SERIES.map((s) => (
                  <Line key={s.key} type="linear" dataKey={s.key} stroke={s.color} strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} isAnimationActive={false} />
                ))}
              </LineChart>
            </ChartFrame>

            <p className="ff-hint ff-compare__swipe">Desliza la tabla a los lados para ver los tres escenarios.</p>
            <div className="ff-compare" role="region" aria-label="Comparación de los tres escenarios" tabIndex={0}>
              <table className="ff-compare__table ff-compare__table--3">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="ff-sr">Dato</span>
                    </th>
                    {e.scenarios.map((s) => (
                      <th key={s.key} scope="col">
                        {SCENARIO_LABELS[s.key]}
                        <span className="ff-compare__sub">{HEAD_HINT[s.key]}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {compareRows(e.scenarios).map((r) => (
                    <tr key={r.label} className={r.strong ? "is-strong" : undefined}>
                      <th scope="row">
                        {r.strong ? (
                          <span className="ff-help-label">
                            {r.label} <FfHelp term="ahorroPotencial" />
                          </span>
                        ) : (
                          r.label
                        )}
                      </th>
                      {e.scenarios.map((s) => (
                        <td key={s.key}>{r.value(s)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {e.scenarios.some((s) => s.unfinished.length > 0) && (
              <p className="ff-note ff-note--warning">
                Los totales no están completos donde dice «No termina»: con lo que está anotado no se acaba {[...new Set(e.scenarios.flatMap((s) => s.unfinished))].map((n) => `«${n}»`).join(", ")}.
              </p>
            )}
            <AttackFirst e={e} onPick={setMethod} />
            <details className="ff-cdash__notes">
              <summary>Cómo se calcula</summary>
              <ul className="ff-compare__notes">
                <li>
                  Arranca en {formatMoney(e.principal)}: el capital de tus créditos y tarjetas (de lo compartido, tu parte). Los créditos sin tasa van con lo que falta de sus cuotas.
                </li>
                <li>«Con abonos» es tu plan, más lo que escribas arriba y las cuotas que se liberan al terminar cada deuda.</li>
                {data.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </details>
          </div>
        </>
      )}
      <p className="ff-hint">Es una proyección: no guarda nada ni cambia tus créditos.</p>
    </section>
  );
}
