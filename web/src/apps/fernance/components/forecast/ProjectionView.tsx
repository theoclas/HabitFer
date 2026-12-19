import { DownloadOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Segmented, Select, Skeleton } from "antd";
import dayjs from "dayjs";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { downloadXlsx, fetchProjection, fetchScenarios, savePlanningSettings } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { HORIZONS, LINE_LABELS, LINES_IN, LINES_OUT, VIEW_LABELS, defaultView, fitView, monthsBetween, partialPeriod, periodTitle, viewsFor } from "../../forecast";
import { formatMoneyIn, formatMoneyShort, fullDate } from "../../money";
import type { Projection, ProjectionLine, ProjectionPeriod, ProjectionView as View, Scenario } from "../../types";
import { Assumptions } from "../credit/SolvePreview";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";

const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const n = (v: string | number | null | undefined) => Number(v ?? 0);

/** La etiqueta corta del eje: «ene 27», «2.ª ene», «22 dic» o «2027». */
function axisLabel(view: View, p: ProjectionPeriod): string {
  const [y, m, d] = p.from.split("-").map(Number);
  if (view === "YEAR") return String(y);
  if (view === "MONTH") return `${MONTHS_SHORT[m - 1]} ${String(y).slice(2)}`;
  if (view === "QUINCENA") return `${p.key.endsWith("Q1") ? "1.ª" : "2.ª"} ${MONTHS_SHORT[m - 1]}`;
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

type Point = { key: string; label: string; title: string; closing: number; lowest: number; lowestDate: string };

/** Dinero al cerrar (esmeralda) y lo más bajo del periodo (oro): los mismos colores de las otras gráficas. */
const SERIES = [
  { key: "closing", label: "Al cerrar el periodo", className: "is-term", color: "var(--ff-chart-term)" },
  { key: "lowest", label: "Lo más bajo del periodo", className: "is-cuota", color: "var(--ff-chart-cuota)" },
] as const;

function ChartTip({ active, payload, fm }: { active?: boolean; payload?: { payload: Point }[]; fm: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="ff-tip">
      <b>{p.title}</b>
      <span className="ff-tip__row">
        <i className="ff-legend__line is-term" aria-hidden="true" />
        Al cerrar: {fm(p.closing)}
      </span>
      <span className="ff-tip__row">
        <i className="ff-legend__line is-cuota" aria-hidden="true" />
        Lo más bajo: {fm(p.lowest)} ({fullDate(p.lowestDate)})
      </span>
    </div>
  );
}

const SOURCE_TEXT = (p: Projection) =>
  p.variable.source === "SETTING"
    ? "lo escribiste tú"
    : p.variable.source === "AVERAGE"
      ? `el promedio de ${p.variable.months === 1 ? "tu último mes" : `tus últimos ${p.variable.months} meses`} en gastos que no vienen de un fijo`
      : "aún no hay gastos para sacar un promedio: escríbelo para una proyección más real";

type Props = {
  scenarioId: string | null;
  onScenario: (id: string | null) => void;
};

/**
 * La proyección de la plata a 1, 3, 6, 12, 24 o 36 meses (o hasta una fecha): por día, semana, quincena, mes o año, con
 * el día en que el saldo queda en rojo aunque el periodo cierre en positivo. Nada de esto toca el saldo real.
 */
export function ProjectionView({ scenarioId, onScenario }: Props) {
  const { scopeParams, accounts, dataVersion } = useFinanceContext();
  const isMobile = useIsMobile();
  const today = todayKey();
  const [horizon, setHorizon] = useState<number | "date">(3);
  const [toDate, setToDate] = useState<string | null>(null);
  const [view, setView] = useState<View>(defaultView(3));
  const [data, setData] = useState<Projection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { message } = App.useApp();
  const [exporting, setExporting] = useState(false);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [editVar, setEditVar] = useState(false);
  const [varDraft, setVarDraft] = useState<number | null>(null);
  const [savingVar, setSavingVar] = useState(false);
  const [varError, setVarError] = useState<string | null>(null);

  const scopedAccount = scopeParams.accountId ? accounts.find((a) => a.id === scopeParams.accountId) : undefined;
  const scopedCard = scopedAccount?.kind === "CREDIT_CARD";
  const months = horizon === "date" ? (toDate ? Math.max(1, monthsBetween(today, toDate) + 1) : 1) : horizon;
  const views = viewsFor(months);
  const shownView = fitView(view, months);

  const query = useMemo(() => {
    if (horizon === "date" && !toDate) return null;
    return {
      ...(horizon === "date" ? { to: toDate as string } : { months: horizon }),
      view: shownView,
      ...(scopeParams.book ? { book: scopeParams.book } : {}),
      ...(scopeParams.accountId && !scopedCard ? { accountId: scopeParams.accountId } : {}),
      ...(scenarioId ? { scenarioId } : {}),
    };
  }, [horizon, toDate, shownView, scopeParams.book, scopeParams.accountId, scopedCard, scenarioId]);

  const load = useCallback(async () => {
    if (!query) return;
    try {
      setError(null);
      setData(await fetchProjection(query));
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo armar la proyección."));
    }
  }, [query]);

  useEffect(() => {
    setData(null);
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    fetchScenarios()
      .then(setScenarios)
      .catch(() => setScenarios([]));
  }, [dataVersion]);

  const cur = data?.currency ?? "COP";
  const fm = (v: string | number | null | undefined) => formatMoneyIn(v ?? 0, cur);
  const points: Point[] = useMemo(
    () =>
      (data?.periods ?? []).map((p) => ({
        key: p.key,
        label: axisLabel(data?.view ?? "MONTH", p),
        title: periodTitle(data?.view ?? "MONTH", p),
        closing: n(p.closing),
        lowest: n(p.lowest),
        lowestDate: p.lowestDate,
      })),
    [data],
  );
  // Solo las filas que tienen algo en algún periodo (si todas están en cero, se muestran igual para no dejar la tabla vacía).
  const usedLines = (list: ProjectionLine[]) => {
    const used = list.filter((l) => (data?.periods ?? []).some((p) => n(p.lines[l]) !== 0));
    return used.length ? used : list.slice(0, 1);
  };
  const hasDebt = (data?.periods ?? []).some((p) => p.debt !== null);
  const anyNegative = points.some((p) => p.lowest < 0);

  const saveVariable = async (value: number | null) => {
    setSavingVar(true);
    setVarError(null);
    try {
      await savePlanningSettings({ variableMonthly: value });
      setEditVar(false);
      await load();
    } catch (err) {
      setVarError(apiErrorMessage(err, "No se pudo guardar."));
    } finally {
      setSavingVar(false);
    }
  };

  /** La misma proyección de la pantalla, en Excel (todo lo que trae es estimado). */
  const exportXlsx = async () => {
    if (!query) return;
    setExporting(true);
    try {
      const params = Object.fromEntries(Object.entries(query).map(([k, v]) => [k, v === undefined || v === null ? undefined : String(v)]));
      const name = await downloadXlsx({ kind: "projection", params });
      message.success(`Listo: se descargó «${name}».`);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo armar el Excel."));
    } finally {
      setExporting(false);
    }
  };

  const horizonOptions = [
    ...HORIZONS.map((h) => ({ value: h, label: h === 1 ? "1 mes" : `${h} meses` })),
    { value: "date" as const, label: "Hasta una fecha…" },
  ];

  return (
    <section className="ff-card" aria-labelledby="ff-proj-title">
      <div className="ff-card__head">
        <h2 id="ff-proj-title" className="ff-section-title">
          Proyección de tu plata
        </h2>
        <span className="ff-actions">
          <Button size="small" icon={<DownloadOutlined />} loading={exporting} disabled={!query} onClick={() => void exportXlsx()}>
            Descargar Excel
          </Button>
          <FfHelp term="proyectado" />
        </span>
      </div>
      <div className="ff-projbar">
        <label className="ff-plan__field">
          <span>Hasta</span>
          <Select
            aria-label="Hasta cuándo proyectar"
            value={horizon}
            onChange={(v) => setHorizon(v)}
            options={horizonOptions}
            style={{ minWidth: 150 }}
          />
        </label>
        {horizon === "date" && (
          <label className="ff-plan__field">
            <span>Fecha</span>
            <DatePicker
              aria-label="Fecha final de la proyección"
              format="D MMM YYYY"
              value={toDate ? dayjs(toDate) : null}
              onChange={(d) => setToDate(d ? d.format("YYYY-MM-DD") : null)}
              disabledDate={(d) => d.isBefore(dayjs(today).add(1, "day"), "day") || d.isAfter(dayjs(today).add(36, "month"), "day")}
              allowClear={false}
            />
          </label>
        )}
        <label className="ff-plan__field">
          <span>Con</span>
          <Select
            aria-label="Escenario"
            value={scenarioId ?? ""}
            onChange={(v) => onScenario(v || null)}
            options={[{ value: "", label: "Lo de hoy (sin simular)" }, ...scenarios.map((s) => ({ value: s.id, label: `Escenario: ${s.name}` }))]}
            style={{ minWidth: 200 }}
          />
        </label>
      </div>
      <Segmented
        aria-label="Cómo ver la proyección"
        className="ff-tabs"
        value={shownView}
        onChange={(v) => setView(v as View)}
        options={views.map((v) => ({ value: v, label: VIEW_LABELS[v] }))}
      />
      {scopedCard && (
        <p className="ff-note ff-note--info">
          Una tarjeta no tiene plata propia para proyectar: sus pagos salen de la cuenta con que la pagas. Te muestro tus cuentas de plata.
        </p>
      )}
      {horizon === "date" && !toDate && <p className="ff-hint">Elige hasta qué fecha quieres ver (máximo 36 meses).</p>}
      {error && (
        <p className="ff-note ff-note--error">
          {error}{" "}
          <Button size="small" onClick={() => void load()}>
            Reintentar
          </Button>
        </p>
      )}
      {query && !data && !error && <Skeleton active paragraph={{ rows: 6 }} />}
      {data && (
        <>
          {data.scenario && (
            <p className="ff-note ff-note--info">
              Estás viendo el escenario <b>«{data.scenario.name}»</b>: es una simulación y no cambia tus datos.{" "}
              <button type="button" className="ff-linkbtn" onClick={() => onScenario(null)}>
                Ver lo de hoy
              </button>
            </p>
          )}
          <dl className="ff-sums ff-sums--row ff-sums--money">
            <div>
              <dt>Empiezas con</dt>
              <dd>{fm(data.opening)}</dd>
            </div>
            <div>
              <dt>Entra</dt>
              <dd className="ff-amount--in">{fm(data.income)}</dd>
            </div>
            <div>
              <dt>Sale</dt>
              <dd>{fm(data.expense)}</dd>
            </div>
            <div className="ff-sums__total">
              <dt>Terminas con</dt>
              <dd className={n(data.closing) < 0 ? "ff-amount--out" : undefined}>{fm(data.closing)}</dd>
            </div>
            <div>
              <dt>Lo más bajo</dt>
              <dd className={n(data.lowest.balance) < 0 ? "ff-amount--out" : undefined}>
                {fm(data.lowest.balance)}
                <small className="ff-cal__when"> el {fullDate(data.lowest.date)}</small>
              </dd>
            </div>
            {data.endDebt !== null && (
              <div>
                <dt>Deuda al final</dt>
                <dd>{formatMoneyIn(data.endDebt, "COP")}</dd>
              </div>
            )}
          </dl>

          {data.firstRedDay ? (
            <div className="ff-note ff-note--warning" role="status">
              <p>
                Tu saldo queda en rojo {data.redDays === 1 ? "1 día" : `${data.redDays} días`}: el primero es el <b>{fullDate(data.firstRedDay)}</b>
                {n(data.closing) >= 0 ? ", aunque terminas en positivo" : ""}.
              </p>
              <ul className="ff-compare__notes">
                {data.redStretches.slice(0, 3).map((s) => (
                  <li key={s.from}>
                    {s.from === s.to ? `El ${fullDate(s.from)}` : `Del ${fullDate(s.from)} al ${fullDate(s.to)}`}: lo más bajo es {fm(s.lowest)} el{" "}
                    {fullDate(s.lowestDate)}.
                  </li>
                ))}
              </ul>
              <p>Mueve un pago, confirma un ingreso o pasa plata a esa cuenta antes de esos días.</p>
            </div>
          ) : (
            <p className="ff-note ff-note--info">Ningún día de este horizonte quedas en rojo.</p>
          )}

          <div className="ff-varline">
            {editVar ? (
              <div className="ff-varline__edit">
                <label htmlFor="ff-var-input" className="ff-field__label">
                  Gastos variables al mes
                </label>
                <MoneyInput
                  id="ff-var-input"
                  allowZero
                  prefix="$"
                  value={varDraft ?? undefined}
                  onChange={(v) => setVarDraft(v === null || v === undefined ? null : Number(v))}
                />
                <span className="ff-actions">
                  <Button type="primary" size="small" loading={savingVar} disabled={varDraft === null} onClick={() => void saveVariable(varDraft)}>
                    Guardar
                  </Button>
                  {data.variable.source === "SETTING" && (
                    <Button size="small" disabled={savingVar} onClick={() => void saveVariable(null)}>
                      Usar el promedio
                    </Button>
                  )}
                  <Button size="small" disabled={savingVar} onClick={() => setEditVar(false)}>
                    Cancelar
                  </Button>
                </span>
                {varError && (
                  <p className="ff-field__error" role="alert">
                    {varError}
                  </p>
                )}
              </div>
            ) : (
              <p className="ff-hint">
                Gastos variables (mercado, transporte, salidas): <b>{formatMoneyIn(data.variable.monthly, "COP")}</b> al mes, estimado ({SOURCE_TEXT(data)}).{" "}
                <button
                  type="button"
                  className="ff-linkbtn"
                  onClick={() => {
                    setVarDraft(data.variable.monthly);
                    setVarError(null);
                    setEditVar(true);
                  }}
                >
                  Cambiar
                </button>
              </p>
            )}
          </div>

          {points.length > 1 && (
            <figure className="ff-chart">
              <figcaption className="ff-chart__head">
                <span className="ff-chart__title">Tu plata en el tiempo</span>
              </figcaption>
              <ul className="ff-legend">
                {SERIES.map((s) => (
                  <li key={s.key}>
                    <i className={`ff-legend__line ${s.className}`} aria-hidden="true" />
                    {s.label}
                  </li>
                ))}
              </ul>
              <div
                className="ff-chart__plot"
                role="img"
                aria-label="La plata al cerrar cada periodo y lo más bajo de cada uno. Los valores están en la tabla de abajo."
              >
                <ResponsiveContainer>
                  <LineChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: "var(--ff-muted)", fontSize: 11 }}
                      axisLine={{ stroke: "var(--ff-line)" }}
                      tickLine={false}
                      minTickGap={20}
                      interval="preserveStartEnd"
                    />
                    <YAxis tickFormatter={(v: number) => formatMoneyShort(v)} tick={{ fill: "var(--ff-muted)", fontSize: 11 }} axisLine={false} tickLine={false} width={78} />
                    {anyNegative && <ReferenceLine y={0} stroke="var(--ff-cobre)" strokeWidth={1} />}
                    <Tooltip content={<ChartTip fm={(v) => fm(v)} />} cursor={{ stroke: "var(--ff-muted)", strokeWidth: 1 }} />
                    {SERIES.map((s) => (
                      <Line
                        key={s.key}
                        type="linear"
                        dataKey={s.key}
                        name={s.label}
                        stroke={s.color}
                        strokeWidth={2}
                        dot={points.length <= 14 ? { r: 3, strokeWidth: 0, fill: s.color } : false}
                        activeDot={{ r: 4, stroke: "var(--ff-surface)", strokeWidth: 2 }}
                        isAnimationActive={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </figure>
          )}

          {isMobile ? (
            <ul className="ff-projcards" aria-label="La proyección por periodo">
              {data.periods.map((p) => (
                <PeriodCard key={p.key} p={p} view={data.view} fm={fm} hasDebt={hasDebt} />
              ))}
            </ul>
          ) : (
            <div className="ff-projtable" role="region" aria-label="La proyección por periodo" tabIndex={0}>
              <table className="ff-compare__table">
                <thead>
                  <tr>
                    <th scope="col" className="ff-projtable__corner">
                      Concepto
                    </th>
                    {data.periods.map((p) => (
                      <th key={p.key} scope="col">
                        {periodTitle(data.view, p)}
                        {partialPeriod(data.view, p) ? " *" : ""}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Empiezas con</th>
                    {data.periods.map((p) => (
                      <td key={p.key}>{fm(p.opening)}</td>
                    ))}
                  </tr>
                  {usedLines(LINES_IN).map((l) => (
                    <tr key={l}>
                      <th scope="row">{LINE_LABELS[l]}</th>
                      {data.periods.map((p) => (
                        <td key={p.key} className={n(p.lines[l]) ? "ff-amount--in" : "ff-amount--muted"}>
                          {n(p.lines[l]) ? fm(p.lines[l]) : "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {usedLines(LINES_OUT).map((l) => (
                    <tr key={l}>
                      <th scope="row">{LINE_LABELS[l]}</th>
                      {data.periods.map((p) => (
                        <td key={p.key} className={n(p.lines[l]) ? undefined : "ff-amount--muted"}>
                          {n(p.lines[l]) ? `−${fm(p.lines[l])}` : "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="is-strong">
                    <th scope="row">Dinero disponible</th>
                    {data.periods.map((p) => (
                      <td key={p.key} className={n(p.closing) < 0 ? "ff-amount--out" : undefined}>
                        {fm(p.closing)}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">Lo más bajo</th>
                    {data.periods.map((p) => (
                      <td key={p.key} className={n(p.lowest) < 0 ? "ff-amount--out" : undefined}>
                        {fm(p.lowest)}
                        {p.redDays > 0 && <span className="ff-projtable__red">{p.redDays === 1 ? "1 día en rojo" : `${p.redDays} días en rojo`}</span>}
                      </td>
                    ))}
                  </tr>
                  {hasDebt && (
                    <tr>
                      <th scope="row">Deuda restante</th>
                      {data.periods.map((p) => (
                        <td key={p.key}>{p.debt === null ? "—" : formatMoneyIn(p.debt, "COP")}</td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {data.periods.some((p) => partialPeriod(data.view, p)) && !isMobile && (
            <p className="ff-hint">* El periodo no está completo: empieza hoy o termina con el horizonte.</p>
          )}
          {data.notes.map((t) => (
            <p key={t} className="ff-note">
              {t}
            </p>
          ))}
          <Assumptions items={data.assumptions} />
        </>
      )}
    </section>
  );
}

/** Un periodo en el teléfono: el total a la vista y el detalle al abrirlo. */
function PeriodCard({ p, view, fm, hasDebt }: { p: ProjectionPeriod; view: View; fm: (v: string | number) => string; hasDebt: boolean }) {
  const lines = [...LINES_IN, ...LINES_OUT].filter((l) => n(p.lines[l]) !== 0);
  return (
    <li>
      <details className="ff-amort__card">
        <summary>
          <span className="ff-projcard__title">
            {periodTitle(view, p)}
            {partialPeriod(view, p) ? <small> (incompleto)</small> : null}
          </span>
          <b className={n(p.closing) < 0 ? "ff-amount--out" : undefined}>{fm(p.closing)}</b>
          {p.redDays > 0 && <span className="ff-chip ff-chip--late">{p.redDays === 1 ? "1 día en rojo" : `${p.redDays} días en rojo`}</span>}
        </summary>
        <dl className="ff-kv">
          <div>
            <dt>Empiezas con</dt>
            <dd>{fm(p.opening)}</dd>
          </div>
          {lines.map((l) => (
            <div key={l}>
              <dt>{LINE_LABELS[l]}</dt>
              <dd className={LINES_IN.includes(l) ? "ff-amount--in" : undefined}>{LINES_IN.includes(l) ? fm(p.lines[l]) : `−${fm(p.lines[l])}`}</dd>
            </div>
          ))}
          <div>
            <dt>Lo más bajo</dt>
            <dd className={n(p.lowest) < 0 ? "ff-amount--out" : undefined}>
              {fm(p.lowest)} · {fullDate(p.lowestDate)}
            </dd>
          </div>
          {hasDebt && (
            <div>
              <dt>Deuda restante</dt>
              <dd>{p.debt === null ? "—" : formatMoneyIn(p.debt, "COP")}</dd>
            </div>
          )}
        </dl>
        {p.top.length > 0 && (
          <ul className="ff-projcard__top" aria-label="Lo más grande del periodo">
            {p.top.map((t, i) => (
              <li key={`${t.date}-${i}`}>
                <span>
                  {fullDate(t.date)} · {t.label}
                  {t.estimated ? " (estimado)" : ""}
                </span>
                <b className={n(t.amount) > 0 ? "ff-amount--in" : undefined}>{n(t.amount) > 0 ? `+${fm(t.amount)}` : `−${fm(Math.abs(n(t.amount)))}`}</b>
              </li>
            ))}
          </ul>
        )}
      </details>
    </li>
  );
}
