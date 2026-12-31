import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import { App, Button, InputNumber, Modal, Skeleton } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchHealth, savePlanningSettings } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { coverageText, healthLimitsProblem, LEVEL_LABELS, levelTone, rangesProblem } from "../../forecast";
import { formatMoney, fullDate } from "../../money";
import { monthTitle } from "../../planning";
import type { Health, HealthMonth, LoadLevel } from "../../types";
import { EmptyState } from "../bits";
import { CapacityCard } from "./CapacityCard";

const BASE = "/app/fernance";
const n = (v: string | number | null | undefined) => Number(v ?? 0);
const pct = (v: string | null) => (v === null ? "—" : `${n(v).toFixed(1).replace(".", ",").replace(/,0$/, "")} %`);

const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function LevelChip({ level }: { level: LoadLevel | null }) {
  if (!level) return <span className="ff-chip">Sin ingresos</span>;
  return <span className={`ff-chip ${levelTone(level)}`}>{LEVEL_LABELS[level]}</span>;
}

/** El renglón de un indicador: su nombre, su valor, cómo va y la cuenta con números. */
function Indicator({ label, value, chip, text, late = false }: { label: string; value: string; chip?: React.ReactNode; text: React.ReactNode; late?: boolean }) {
  return (
    <div className={`ff-tile${late ? " ff-tile--late" : ""}`}>
      <span className="ff-tile__label">{label}</span>
      <span className="ff-tile__value">
        {value} {chip}
      </span>
      <span className="ff-tile__sub">{text}</span>
    </div>
  );
}

const OK_CHIP = <span className="ff-chip ff-chip--ok">Bien</span>;
const lateChip = (text: string) => <span className="ff-chip ff-chip--late">{text}</span>;

/** De qué se componen los pagos planeados de un mes (para que se vea de dónde sale el total). */
function plannedText(m: HealthMonth): string {
  const parts = [`cuotas obligatorias ${formatMoney(m.required)}`];
  if (n(m.overdue) > 0) parts.push(`vencido de antes ${formatMoney(m.overdue)}`);
  if (n(m.additional) > 0) parts.push(`de más ${formatMoney(m.additional)}`);
  if (n(m.cardPaid) > 0) parts.push(`ya pagado a tarjetas ${formatMoney(m.cardPaid)}`);
  if (n(m.prepaid) > 0) parts.push(`menos ${formatMoney(m.prepaid)} que ya habías pagado antes`);
  return parts.join(" · ");
}

/**
 * Salud financiera: qué tanto se llevan tus deudas, cuánto te queda libre, cuánto podrías ahorrar y cuántos meses
 * aguantas con lo que tienes. Las cuentas las hace la API (una sola fórmula del dinero libre); aquí solo se muestran.
 * Los límites son referencias tuyas para planear, no la decisión de un banco.
 */
export function HealthView() {
  const { dataVersion } = useFinanceContext();
  const [data, setData] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rangesOpen, setRangesOpen] = useState(false);
  /** 0 = el mes de hoy; de 1 a 12, los que siguen. */
  const [at, setAt] = useState(0);

  const load = useCallback(async () => {
    try {
      setError(null);
      const fresh = await fetchHealth();
      // Sin conexión puede llegar la copia guardada de una versión anterior, sin estos datos.
      if (!fresh?.current || !fresh.coverage) {
        setError("La copia guardada es de una versión anterior. Conéctate a internet y vuelve a intentar.");
        return;
      }
      setData(fresh);
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo calcular tu salud financiera."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  if (error)
    return (
      <EmptyState title="No se pudo calcular tu salud financiera" action={<Button onClick={() => void load()}>Reintentar</Button>}>
        {error}
      </EmptyState>
    );
  if (!data) return <Skeleton active paragraph={{ rows: 8 }} />;

  const all = [data.current, ...data.months];
  const m = all[Math.min(at, all.length - 1)];
  const c = data.coverage;
  const pos = data.position;
  const lim = data.limits;
  const r = data.ranges;
  const monthName = monthTitle(m.month);
  const maxLoad = Math.max(r.high + 10, ...all.map((x) => n(x.load)));
  const skipped = (data.variable.skipped?.fixed ?? 0) + (data.variable.skipped?.debts ?? 0);
  const responsibilities = n(m.fixed) + n(m.family);
  /** Sin un ingreso de cada mes anotado no hay contra qué comparar: se pide, en vez de alarmar. */
  const noIncome = n(m.income) <= 0;

  return (
    <div className="ff-health">
      <section className="ff-card" aria-labelledby="ff-health-title">
        <div className="ff-card__head">
          <h2 id="ff-health-title" className="ff-section-title">
            Tu salud financiera
          </h2>
          <span className="ff-health__month">
            <Button size="small" icon={<LeftOutlined />} aria-label="Mes anterior" disabled={at === 0} onClick={() => setAt(at - 1)} />
            <span aria-live="polite">
              <b>{monthName}</b> {m.current ? <span className="ff-chip">este mes</span> : <span className="ff-chip ff-chip--gold">proyectado</span>}
            </span>
            <Button size="small" icon={<RightOutlined />} aria-label="Mes siguiente" disabled={at >= all.length - 1} onClick={() => setAt(at + 1)} />
          </span>
        </div>
        {noIncome && (
          <p className="ff-note ff-note--info">
            No hay un ingreso de cada mes anotado{m.current ? " este mes" : " para ese mes"}: agrega tu salario o tus quincenas en <Link to={`${BASE}/plan?tab=fijos`}>tus fijos</Link> para
            calcular tus porcentajes. Mientras tanto, el dinero libre solo muestra lo que tienes que pagar.
          </p>
        )}
        <div className="ff-tiles ff-tiles--stack ff-health__tiles">
          <Indicator
            label="Endeudamiento"
            value={pct(m.load)}
            chip={<LevelChip level={m.level} />}
            late={m.level === "HIGH"}
            text={<>Cuotas obligatorias ÷ ingresos de cada mes. {m.texts.load}</>}
          />
          <Indicator
            label="Esfuerzo planificado"
            value={pct(m.budgeted)}
            chip={m.effortLevel === "OVER" ? lateChip(`Más de ${lim.effortPct} %`) : m.effortLevel ? OK_CHIP : null}
            late={m.effortLevel === "OVER"}
            text={<>Lo que planeas pagar a tus deudas ÷ ingresos de cada mes. {m.texts.effort}</>}
          />
          <Indicator
            label="Dinero libre"
            value={formatMoney(m.freeMoney)}
            chip={noIncome ? <span className="ff-chip ff-chip--gold">Falta tu ingreso</span> : m.freeLevel === "NEGATIVE" ? lateChip("No alcanza") : m.freeLevel === "LOW" ? lateChip(`Menos de ${lim.minFreePct} %`) : m.freeLevel ? OK_CHIP : null}
            late={!noIncome && m.freeLevel === "NEGATIVE"}
            text="Lo que queda de tus ingresos de cada mes después de responsabilidades, día a día y créditos. Abajo está la cuenta."
          />
          <Indicator label="Capacidad de ahorro" value={pct(m.freePct)} text={<>Dinero libre ÷ ingresos de cada mes. {m.texts.capacity}</>} />
          <Indicator
            label="Cobertura de gastos"
            value={coverageText(c)}
            chip={c.status === "LOW" ? lateChip(n(c.shortNow) > 0 ? "No cubre este mes" : `Menos de ${String(lim.minCoverageMonths).replace(".", ",")}`) : c.status ? OK_CHIP : null}
            late={c.status === "LOW"}
            text={
              c.months === null
                ? "Anota tus responsabilidades y tus créditos para saber cuánto aguantas con lo que tienes."
                : "Cuánto podrías pagar tus obligaciones con lo que tienes hoy, si no entrara nada."
            }
          />
        </div>
        <div className="ff-ranges">
          <ul className="ff-ranges__list" aria-label="Rangos del endeudamiento">
            <li>
              <span className="ff-chip ff-chip--ok">Baja</span> menos de {r.low} %
            </li>
            <li>
              <span className="ff-chip ff-chip--gold">Moderada</span> {r.low} % a {r.moderate} %
            </li>
            <li>
              <span className="ff-chip ff-chip--late">Elevada</span> {r.moderate} % a {r.high} %
            </li>
            <li>
              <span className="ff-chip ff-chip--late">Alta</span> más de {r.high} %
            </li>
          </ul>
          <Button size="small" onClick={() => setRangesOpen(true)}>
            Cambiar mis límites
          </Button>
        </div>
        <p className="ff-hint">{data.disclaimer}</p>
      </section>

      <div className="ff-plan-grid">
        <section className="ff-card" aria-labelledby="ff-health-month">
          <h3 id="ff-health-month" className="ff-section-title">
            De dónde sale tu dinero libre
          </h3>
          <p className="ff-hint">
            {capitalize(monthName)}
            {m.current ? ": lo ya pagado va con su valor real; lo que falta, con lo planeado." : ": todo es proyectado con tus fijos y tus planes de hoy."}
          </p>
          <ul className="ff-budget__lines">
            <li>
              <span>Ingresos de cada mes</span>
              <b className="ff-amount--in">{formatMoney(m.income)}</b>
            </li>
            <li>
              <span>− Responsabilidades{n(m.family) > 0 ? ` (${formatMoney(m.family)} de tu familia)` : ""}</span>
              <b>{formatMoney(responsibilities)}</b>
            </li>
            <li>
              <span>
                − Gastos del día a día{" "}
                <span className="ff-chip ff-chip--gold">
                  {data.variable.source === "SETTING" ? "lo que escribiste" : data.variable.source === "AVERAGE" ? "estimado" : "sin datos"}
                </span>
              </span>
              <b>{formatMoney(m.variable)}</b>
            </li>
            <li>
              <span>− Pagos planeados de tus créditos</span>
              <b>{formatMoney(m.planned)}</b>
              {(n(m.planned) > 0 || n(m.prepaid) > 0) && <small className="ff-health__detail">{plannedText(m)}</small>}
            </li>
            <li className="ff-budget__total">
              <span>Dinero libre</span>
              <b className={n(m.freeMoney) < 0 ? "ff-amount--out" : "ff-amount--in"}>{formatMoney(m.freeMoney)}</b>
            </li>
            {n(m.savings) > 0 && (
              <>
                <li>
                  <span>− Lo que apartas para ahorrar ({pct(m.savingsRate)} de tus ingresos)</span>
                  <b>{formatMoney(m.savings)}</b>
                </li>
                <li>
                  <span>Te queda después de ahorrar</span>
                  <b className={n(m.liquidity) < 0 ? "ff-amount--out" : undefined}>{formatMoney(m.liquidity)}</b>
                </li>
              </>
            )}
          </ul>
          {n(m.shortfall) > 0 && (
            <p className="ff-note ff-note--info">
              Tus pagos planeados no alcanzan para las cuotas: faltan {formatMoney(m.shortfall)}. Aquí se cuenta la cuota completa; mira cuál es en{" "}
              <Link to={`${BASE}/credits`}>Créditos</Link>.
            </p>
          )}
          {(n(m.extraIncome) > 0 || n(m.oneTime) > 0 || n(m.paidApart) > 0) && (
            <div className="ff-health__extra">
              <h4>Aparte: lo extraordinario de este mes</h4>
              <ul className="ff-budget__lines">
                {n(m.extraIncome) > 0 && (
                  <li>
                    <span>+ Primas, cesantías y otros ingresos extraordinarios</span>
                    <b className="ff-amount--in">{formatMoney(m.extraIncome)}</b>
                  </li>
                )}
                {n(m.oneTime) > 0 && (
                  <li>
                    <span>− Abonos únicos de tu plan</span>
                    <b>{formatMoney(m.oneTime)}</b>
                  </li>
                )}
                {n(m.paidApart) > 0 && (
                  <li>
                    <span>− Abonos, cuotas de otros meses e intereses que ya pagaste</span>
                    <b>{formatMoney(m.paidApart)}</b>
                  </li>
                )}
                <li>
                  <span>Te queda con todo</span>
                  <b className={n(m.withExtra) < 0 ? "ff-amount--out" : undefined}>{formatMoney(m.withExtra)}</b>
                </li>
              </ul>
            </div>
          )}
          {m.current && n(m.variableReal) > 0 && <p className="ff-hint">Del día a día ya anotaste {formatMoney(m.variableReal)}; el resto es lo estimado para los días que faltan.</p>}
          {n(m.otherIncome) > 0 && (
            <p className="ff-note ff-note--info">
              Este mes anotaste {formatMoney(m.otherIncome)} en ingresos sueltos que no están contados aquí. Si llegan todos los meses, agrégalos en{" "}
              <Link to={`${BASE}/plan?tab=fijos`}>tus fijos</Link>; si no, márcalos como extraordinarios en Movimientos.
            </p>
          )}
          {data.variable.source === "AVERAGE" && (
            <p className="ff-hint">
              El día a día es el promedio de {data.variable.months === 1 ? "tu último mes completo" : `tus últimos ${data.variable.months} meses completos`}
              {skipped > 0 ? `. No cuenta otra vez ${skipped === 1 ? "un gasto que ya está" : `${skipped} gastos que ya están`} en tus responsabilidades o en tus deudas` : ""}.
            </p>
          )}
          {n(data.extraIncomeYear) > 0 && <p className="ff-hint">En los próximos 12 meses te entran {formatMoney(data.extraIncomeYear)} extraordinarios: no suben tus porcentajes.</p>}
          <p className="ff-hint">
            Los ingresos y las responsabilidades salen de <Link to={`${BASE}/plan?tab=fijos`}>tus fijos</Link>: allí marcas lo extraordinario y lo de tu familia.
          </p>
        </section>

        <section className="ff-card" aria-labelledby="ff-health-series">
          <h3 id="ff-health-series" className="ff-section-title">
            Tu endeudamiento, mes a mes
          </h3>
          <ul className="ff-loadbars" aria-label="Endeudamiento de este mes y los 12 que siguen">
            {all.map((x) => (
              <li key={x.month}>
                <span className="ff-loadbars__month">{monthTitle(x.month).replace(" de ", " ")}</span>
                <span className="ff-loadbars__bar" aria-hidden="true">
                  <i className={x.level === "LOW" ? "is-ok" : x.level === "MODERATE" ? "is-gold" : x.level ? "is-late" : ""} style={{ width: `${Math.min(100, (n(x.load) / maxLoad) * 100)}%` }} />
                  <span className="ff-loadbars__mark" style={{ left: `${(r.low / maxLoad) * 100}%` }} />
                  <span className="ff-loadbars__mark" style={{ left: `${(r.moderate / maxLoad) * 100}%` }} />
                  <span className="ff-loadbars__mark" style={{ left: `${(r.high / maxLoad) * 100}%` }} />
                </span>
                <span className="ff-loadbars__value">
                  {pct(x.load)}
                  {x.level ? ` · ${LEVEL_LABELS[x.level].toLowerCase()}` : ""}
                </span>
              </li>
            ))}
          </ul>
          <p className="ff-hint">Las rayas marcan tus rangos. Baja a medida que terminas deudas.</p>
        </section>
      </div>

      <div className="ff-plan-grid">
        <section className="ff-card" aria-labelledby="ff-health-cover">
          <h3 id="ff-health-cover" className="ff-section-title">
            Cuánto aguantas con lo que tienes
          </h3>
          {c.months === null ? (
            <p className="ff-hint">Todavía no hay obligaciones anotadas para los próximos meses.</p>
          ) : (
            <>
              <ul className="ff-budget__lines">
                <li>
                  <span>Tu dinero líquido de hoy</span>
                  <b>{formatMoney(c.liquid)}</b>
                </li>
                <li>
                  <span>− Lo que falta pagar de este mes</span>
                  <b>{formatMoney(c.pendingNow)}</b>
                </li>
                <li className="ff-budget__total">
                  <span>{c.shortNow ? "Te falta para este mes" : "Queda para los meses que siguen"}</span>
                  <b className={c.shortNow ? "ff-amount--out" : "ff-amount--in"}>{formatMoney(c.shortNow ?? c.available)}</b>
                </li>
              </ul>
              {n(c.overdueFixed) > 0 && (
                <p className="ff-note ff-note--info">
                  Lo que falta pagar incluye {formatMoney(c.overdueFixed)} de responsabilidades de meses pasados sin marcar. Si ya las pagaste, márcalas en{" "}
                  <Link to={`${BASE}/responsibilities`}>Responsabilidades</Link>.
                </p>
              )}
              {!c.shortNow && c.steps.length > 0 && (
                <ul className="ff-loadbars ff-loadbars--cover" aria-label="Mes por mes, cuánto cubres">
                  {c.steps.slice(0, 6).map((x) => {
                    const part = n(x.amount) > 0 ? (n(x.covered) / n(x.amount)) * 100 : 100;
                    return (
                      <li key={x.month}>
                        <span className="ff-loadbars__month">{monthTitle(x.month).replace(" de ", " ")}</span>
                        <span className="ff-loadbars__bar" aria-hidden="true">
                          <i className={part >= 100 ? "is-ok" : "is-late"} style={{ width: `${part}%` }} />
                        </span>
                        <span className="ff-loadbars__value">{part >= 100 ? `cubierto · ${formatMoney(x.amount)}` : `${formatMoney(x.covered)} de ${formatMoney(x.amount)}`}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {!c.shortNow && c.steps.length > 6 && (
                <p className="ff-hint">{c.runsOut ? `Y sigue hasta ${monthTitle(c.runsOut)}, cuando ya no alcanza.` : "Y sigue: alcanza para los 12 meses que se miran."}</p>
              )}
              <p className="ff-hint">El dinero líquido es el de tus cuentas y efectivo, sin inversiones ni cupos de tarjeta. Cuenta tus responsabilidades, el día a día y las cuotas obligatorias de cada mes, sin ningún ingreso ni abonos de más. Es un estimado.</p>
            </>
          )}
        </section>

        <section className="ff-card" aria-labelledby="ff-health-pos">
          <h3 id="ff-health-pos" className="ff-section-title">
            Lo que tienes y lo que debes
          </h3>
          <ul className="ff-budget__lines">
            <li>
              <span>Lo que tienes (con inversiones)</span>
              <b>{formatMoney(pos.assets)}</b>
            </li>
            <li>
              <span>− Capital que debes</span>
              <b>{formatMoney(pos.principal)}</b>
            </li>
            <li className="ff-budget__total">
              <span>
                Patrimonio neto {pos.netWorthEstimated && <span className="ff-chip ff-chip--gold">estimado</span>}
              </span>
              <b className={n(pos.netWorth) < 0 ? "ff-amount--out" : "ff-amount--in"}>{formatMoney(pos.netWorth)}</b>
            </li>
            <li>
              <span>Intereses que faltan con tus planes (estimado)</span>
              <b>{formatMoney(pos.interestLeft)}</b>
            </li>
            <li>
              <span>Sin deudas el</span>
              <b>{pos.debtFreeDate ? fullDate(pos.debtFreeDate) : pos.pendingDebtFree ? "Pendiente" : "Sin deudas"}</b>
            </li>
            {n(pos.helping) > 0 && (
              <li>
                <span>Deudas de otros que ayudas a pagar (no son tuyas)</span>
                <b>{formatMoney(pos.helping)}</b>
              </li>
            )}
          </ul>
          {pos.pendingDebtFree && <p className="ff-hint">Falta información de alguna deuda para saber cuándo terminas.</p>}
        </section>
      </div>

      <section className="ff-card" aria-labelledby="ff-health-cards">
        <h3 id="ff-health-cards" className="ff-section-title">
          Uso de tus tarjetas
        </h3>
        {data.cards.cards.length === 0 ? (
          <div className="ff-actions">
            <p className="ff-hint">No tienes tarjetas de crédito anotadas.</p>
            <Link to="/app/fernance/accounts?nueva=tarjeta">
              <Button>Crear tarjeta</Button>
            </Link>
          </div>
        ) : (
          <>
            <ul className="ff-cardsuse">
              {data.cards.cards.map((c) => {
                const p = c.pct === null ? null : n(c.pct);
                const id = c.key.replace(/^card:/, "");
                return (
                  <li key={c.key}>
                    <span className="ff-cardsuse__top">
                      <Link to={`${BASE}/cards/${id}`}>💳 {c.name}</Link>
                      {c.status === "OVER" && <span className="ff-chip ff-chip--late">Pasaste el cupo</span>}
                      {c.status === "NEAR" && <span className="ff-chip ff-chip--gold">Cerca del límite</span>}
                      {c.status === "NO_LIMIT" && <span className="ff-chip">Sin cupo anotado</span>}
                    </span>
                    {p !== null && (
                      <span className={`ff-progress${p >= data.cardAlertPct ? " ff-progress--warn" : ""}`} role="img" aria-label={`Usas el ${p.toFixed(0)} % del cupo`}>
                        <i style={{ width: `${Math.min(100, p)}%` }} />
                      </span>
                    )}
                    <span className="ff-row__meta">
                      Debes {formatMoney(c.owed)}
                      {c.limit !== null ? ` de ${formatMoney(c.limit)} · ${p === null ? "" : `${p.toFixed(0)} %`}` : " · anota el cupo en la tarjeta para ver cuánto usas"}
                      {c.over !== null ? ` · te pasaste ${formatMoney(c.over)}` : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
            {n(data.cards.total.limit) > 0 && (
              <p className="ff-hint">
                En total usas {pct(data.cards.total.pct)} de {formatMoney(data.cards.total.limit)} de cupo (te quedan {formatMoney(data.cards.total.available)}). Te aviso
                desde el {data.cardAlertPct} %.
              </p>
            )}
          </>
        )}
      </section>

      <CapacityCard initial={data.capacity} settings={data.settings} onSaved={() => void load()} />

      {data.notes.map((t) => (
        <p key={t} className="ff-note">
          {t}
        </p>
      ))}

      <RangesModal open={rangesOpen} health={data} onClose={() => setRangesOpen(false)} onSaved={() => void load()} />
    </div>
  );
}

/** Los límites de Salud: rangos del endeudamiento, pagos planeados, dinero libre, meses cubiertos y tarjetas (referencias personales). */
function RangesModal({ open, health, onClose, onSaved }: { open: boolean; health: Health; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp();
  const [low, setLow] = useState<number | null>(health.ranges.low);
  const [moderate, setModerate] = useState<number | null>(health.ranges.moderate);
  const [high, setHigh] = useState<number | null>(health.ranges.high);
  const [alert, setAlert] = useState<number | null>(health.cardAlertPct);
  const [effort, setEffort] = useState<number | null>(health.limits.effortPct);
  const [free, setFree] = useState<number | null>(health.limits.minFreePct);
  const [coverage, setCoverage] = useState<number | null>(health.limits.minCoverageMonths);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEffort(health.limits.effortPct);
    setFree(health.limits.minFreePct);
    setCoverage(health.limits.minCoverageMonths);
    setLow(health.ranges.low);
    setModerate(health.ranges.moderate);
    setHigh(health.ranges.high);
    setAlert(health.cardAlertPct);
  }, [open, health]);

  const problem =
    rangesProblem({ low, moderate, high }) ??
    healthLimitsProblem({ effort, free, coverage }) ??
    (alert === null || alert < 1 || alert > 100 ? "El aviso de las tarjetas va de 1 % a 100 %." : null);

  const save = async () => {
    if (problem || low === null || moderate === null || high === null || alert === null || effort === null || free === null || coverage === null) return;
    setSaving(true);
    try {
      await savePlanningSettings({
        loadLow: low,
        loadModerate: moderate,
        loadHigh: high,
        cardAlertPct: alert,
        effortAlertPct: effort,
        minFreePct: free,
        minCoverageMonths: coverage,
      });
      message.success("Límites guardados");
      onSaved();
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudieron guardar los límites."));
    } finally {
      setSaving(false);
    }
  };

  const pctInput = (id: string, value: number | null, set: (v: number | null) => void, min = 1) => (
    <InputNumber id={id} min={min} decimalSeparator="," max={100} precision={2} suffix="%" value={value ?? undefined} onChange={(v) => set(v === null || v === undefined ? null : Number(v))} style={{ width: "100%" }} />
  );

  return (
    <Modal
      open={open}
      title="Tus límites de salud financiera"
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      okButtonProps={{ disabled: !!problem }}
      onOk={() => void save()}
      onCancel={onClose}
      destroyOnHidden
    >
      <div className="ff-form-stack">
        <p className="ff-hint">{health.disclaimer}</p>
        <h3 className="ff-budget__title">Endeudamiento (cuotas obligatorias)</h3>
        <div className="ff-grid2">
          <label className="ff-plan__field" htmlFor="ff-r-low">
            <span>Baja hasta</span>
            {pctInput("ff-r-low", low, setLow)}
          </label>
          <label className="ff-plan__field" htmlFor="ff-r-mod">
            <span>Moderada hasta</span>
            {pctInput("ff-r-mod", moderate, setModerate)}
          </label>
          <label className="ff-plan__field" htmlFor="ff-r-high">
            <span>Elevada hasta (alta desde ahí)</span>
            {pctInput("ff-r-high", high, setHigh)}
          </label>
        </div>
        <h3 className="ff-budget__title">Avisarme cuando…</h3>
        <div className="ff-grid2">
          <label className="ff-plan__field" htmlFor="ff-r-effort">
            <span>Los pagos planeados pasen del</span>
            {pctInput("ff-r-effort", effort, setEffort)}
          </label>
          <label className="ff-plan__field" htmlFor="ff-r-free">
            <span>El dinero libre baje del</span>
            {pctInput("ff-r-free", free, setFree, 0)}
          </label>
          <label className="ff-plan__field" htmlFor="ff-r-cover">
            <span>Mi dinero cubra menos de (meses)</span>
            <InputNumber
              id="ff-r-cover"
              min={0}
              max={12}
              precision={1}
              decimalSeparator=","
              value={coverage ?? undefined}
              onChange={(v) => setCoverage(v === null || v === undefined ? null : Number(v))}
              style={{ width: "100%" }}
            />
          </label>
          <label className="ff-plan__field" htmlFor="ff-r-card">
            <span>Una tarjeta use desde el</span>
            {pctInput("ff-r-card", alert, setAlert)}
          </label>
        </div>
        {problem && (
          <p className="ff-field__error" role="alert">
            {problem}
          </p>
        )}
        <button
          type="button"
          className="ff-linkbtn"
          disabled={saving}
          onClick={() => {
            setLow(20);
            setModerate(30);
            setHigh(40);
            setAlert(80);
            setEffort(50);
            setFree(10);
            setCoverage(3);
          }}
        >
          Volver a los de siempre
        </button>
      </div>
    </Modal>
  );
}
