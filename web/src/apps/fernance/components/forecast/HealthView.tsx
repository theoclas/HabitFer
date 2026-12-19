import { App, Button, InputNumber, Modal, Skeleton } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiErrorMessage } from "../../../habitfer/format";
import { fetchHealth, savePlanningSettings } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { LEVEL_LABELS, levelTone, rangesProblem } from "../../forecast";
import { formatMoney, fullDate } from "../../money";
import { monthTitle } from "../../planning";
import type { Health, LoadLevel } from "../../types";
import { EmptyState } from "../bits";
import { CapacityCard } from "./CapacityCard";

const BASE = "/app/fernance";
const n = (v: string | number | null | undefined) => Number(v ?? 0);
const pct = (v: string | null) => (v === null ? "—" : `${n(v).toFixed(1).replace(".", ",").replace(/,0$/, "")} %`);

function LevelChip({ level }: { level: LoadLevel | null }) {
  if (!level) return <span className="ff-chip">Sin ingresos</span>;
  return <span className={`ff-chip ${levelTone(level)}`}>{LEVEL_LABELS[level]}</span>;
}

/**
 * Salud financiera: la carga de tus deudas frente a tus ingresos (con rangos que tú ajustas), lo que te queda al mes,
 * tus tarjetas, tu patrimonio y la capacidad de endeudamiento. Son referencias para planear, no la decisión de un banco.
 */
export function HealthView() {
  const { dataVersion } = useFinanceContext();
  const [data, setData] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rangesOpen, setRangesOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await fetchHealth());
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

  const i = data.indicators;
  const r = data.ranges;
  const monthName = monthTitle(data.month);
  const maxLoad = Math.max(r.high + 10, ...data.months.map((m) => n(m.load)));

  return (
    <div className="ff-health">
      <section className="ff-card" aria-labelledby="ff-health-title">
        <div className="ff-card__head">
          <h2 id="ff-health-title" className="ff-section-title">
            Tu salud financiera
          </h2>
          <span className="ff-hint">Para {monthName}</span>
        </div>
        <div className="ff-tiles ff-tiles--kpi ff-tiles--stack">
          <div className="ff-tile">
            <span className="ff-tile__label">Carga financiera</span>
            <span className="ff-tile__value">{pct(i.load)}</span>
            <span className="ff-tile__sub">
              <LevelChip level={i.level} /> Cuotas obligatorias ÷ ingresos fijos
            </span>
          </div>
          <div className="ff-tile">
            <span className="ff-tile__label">Carga presupuestada</span>
            <span className="ff-tile__value">{pct(i.budgeted)}</span>
            <span className="ff-tile__sub">Con los pagos que planeaste (cuotas y abonos)</span>
          </div>
          <div className={`ff-tile${n(i.liquidity) < 0 ? " ff-tile--late" : ""}`}>
            <span className="ff-tile__label">Te queda al mes</span>
            <span className="ff-tile__value">{formatMoney(i.liquidity)}</span>
            <span className="ff-tile__sub">Después de fijos, variables, cuotas, familia y ahorro</span>
          </div>
          <div className="ff-tile">
            <span className="ff-tile__label">Tasa de ahorro</span>
            <span className="ff-tile__value">{pct(i.savingsRate)}</span>
            <span className="ff-tile__sub">Lo que ahorras ÷ ingresos fijos</span>
          </div>
          <div className="ff-tile">
            <span className="ff-tile__label">Deuda total</span>
            <span className="ff-tile__value">{formatMoney(i.totalDebt)}</span>
            <span className="ff-tile__sub">
              Capital <span className="ff-nowrap">{formatMoney(i.principal)}</span> + intereses que faltan <span className="ff-nowrap">{formatMoney(i.interestLeft)}</span>{" "}
              (estimado)
            </span>
          </div>
          <div className="ff-tile">
            <span className="ff-tile__label">Patrimonio neto</span>
            <span className={`ff-tile__value${n(i.netWorth) < 0 ? " ff-amount--out" : ""}`}>{formatMoney(i.netWorth)}</span>
            <span className="ff-tile__sub">
              Lo que tienes (<span className="ff-nowrap">{formatMoney(i.assets)}</span>) menos lo que debes
              {i.netWorthEstimated ? " · estimado: falta información de alguna deuda" : ""}
            </span>
          </div>
          <div className="ff-tile">
            <span className="ff-tile__label">Sin deudas el</span>
            <span className="ff-tile__value ff-tile__value--date">{i.debtFreeDate ? fullDate(i.debtFreeDate) : "Pendiente"}</span>
            <span className="ff-tile__sub">{i.pendingDebtFree ? "Falta información de alguna deuda" : "Con tus planes de hoy"}</span>
          </div>
          {n(i.helping) > 0 && (
            <div className="ff-tile">
              <span className="ff-tile__label">Ayudas a pagar</span>
              <span className="ff-tile__value">{formatMoney(i.helping)}</span>
              <span className="ff-tile__sub">Deudas de otra persona: no cuentan como tuyas</span>
            </div>
          )}
        </div>
        <p className="ff-hint">{i.loadText}</p>
        <div className="ff-ranges">
          <ul className="ff-ranges__list" aria-label="Rangos de la carga">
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
            Ajustar rangos
          </Button>
        </div>
        <p className="ff-hint">{data.disclaimer}</p>
      </section>

      <div className="ff-plan-grid">
        <section className="ff-card" aria-labelledby="ff-health-month">
          <h3 id="ff-health-month" className="ff-section-title">
            Tu mes ({monthName})
          </h3>
          <ul className="ff-budget__lines">
            <li>
              <span>Ingresos fijos</span>
              <b className="ff-amount--in">{formatMoney(i.income)}</b>
            </li>
            {n(i.extraIncome) > 0 && (
              <li>
                <span>Ingresos extraordinarios (primas y de una vez)</span>
                <b className="ff-amount--in">{formatMoney(i.extraIncome)}</b>
              </li>
            )}
            <li>
              <span>Gastos fijos</span>
              <b>{formatMoney(i.fixed)}</b>
            </li>
            <li>
              <span>Gastos variables ({i.variableSource === "SETTING" ? "lo que escribiste" : i.variableSource === "AVERAGE" ? "promedio, estimado" : "sin datos"})</span>
              <b>{formatMoney(i.variable)}</b>
            </li>
            {n(i.family) > 0 && (
              <li>
                <span>Responsabilidades familiares</span>
                <b>{formatMoney(i.family)}</b>
              </li>
            )}
            <li>
              <span>Cuotas obligatorias</span>
              <b>{formatMoney(i.required)}</b>
            </li>
            {n(i.additional) > 0 && (
              <li>
                <span>Pagos adicionales planeados</span>
                <b>{formatMoney(i.additional)}</b>
              </li>
            )}
            {n(i.savings) > 0 && (
              <li>
                <span>Ahorro</span>
                <b>{formatMoney(i.savings)}</b>
              </li>
            )}
            <li className="ff-budget__total">
              <span>Te queda</span>
              <b className={n(i.liquidity) < 0 ? "ff-amount--out" : "ff-amount--in"}>{formatMoney(i.liquidity)}</b>
            </li>
          </ul>
          {n(i.extraIncomeYear) > 0 && (
            <p className="ff-hint">En los próximos 12 meses te entran {formatMoney(i.extraIncomeYear)} en ingresos extraordinarios.</p>
          )}
          <p className="ff-hint">
            Los ingresos y gastos fijos salen de <Link to={`${BASE}/plan?tab=fijos`}>tus fijos</Link>; marca allí lo que es una responsabilidad familiar.
          </p>
        </section>

        <section className="ff-card" aria-labelledby="ff-health-series">
          <h3 id="ff-health-series" className="ff-section-title">
            Tu carga, mes a mes
          </h3>
          <ul className="ff-loadbars" aria-label="Carga financiera de los próximos 12 meses">
            {data.months.map((m) => (
              <li key={m.month}>
                <span className="ff-loadbars__month">{monthTitle(m.month).replace(" de ", " ")}</span>
                <span className="ff-loadbars__bar" aria-hidden="true">
                  <i className={m.level === "LOW" ? "is-ok" : m.level === "MODERATE" ? "is-gold" : m.level ? "is-late" : ""} style={{ width: `${Math.min(100, (n(m.load) / maxLoad) * 100)}%` }} />
                  <span className="ff-loadbars__mark" style={{ left: `${(r.low / maxLoad) * 100}%` }} />
                  <span className="ff-loadbars__mark" style={{ left: `${(r.moderate / maxLoad) * 100}%` }} />
                  <span className="ff-loadbars__mark" style={{ left: `${(r.high / maxLoad) * 100}%` }} />
                </span>
                <span className="ff-loadbars__value">
                  {pct(m.load)}
                  {m.level ? ` · ${LEVEL_LABELS[m.level].toLowerCase()}` : ""}
                </span>
              </li>
            ))}
          </ul>
          <p className="ff-hint">Las rayas marcan tus rangos. La carga baja a medida que terminas deudas.</p>
        </section>
      </div>

      <section className="ff-card" aria-labelledby="ff-health-cards">
        <h3 id="ff-health-cards" className="ff-section-title">
          Uso de tus tarjetas
        </h3>
        {data.cards.cards.length === 0 ? (
          <p className="ff-hint">No tienes tarjetas de crédito anotadas.</p>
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

/** Ajustar los rangos de la carga y el aviso de las tarjetas (solo referencias personales). */
function RangesModal({ open, health, onClose, onSaved }: { open: boolean; health: Health; onClose: () => void; onSaved: () => void }) {
  const { message } = App.useApp();
  const [low, setLow] = useState<number | null>(health.ranges.low);
  const [moderate, setModerate] = useState<number | null>(health.ranges.moderate);
  const [high, setHigh] = useState<number | null>(health.ranges.high);
  const [alert, setAlert] = useState<number | null>(health.cardAlertPct);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLow(health.ranges.low);
    setModerate(health.ranges.moderate);
    setHigh(health.ranges.high);
    setAlert(health.cardAlertPct);
  }, [open, health]);

  const problem = rangesProblem({ low, moderate, high }) ?? (alert === null || alert < 1 || alert > 100 ? "El aviso de las tarjetas va de 1 % a 100 %." : null);

  const save = async (values: { low: number; moderate: number; high: number; alert: number }) => {
    setSaving(true);
    try {
      await savePlanningSettings({ loadLow: values.low, loadModerate: values.moderate, loadHigh: values.high, cardAlertPct: values.alert });
      message.success("Rangos guardados");
      onSaved();
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudieron guardar los rangos."));
    } finally {
      setSaving(false);
    }
  };

  const pctInput = (id: string, value: number | null, set: (v: number | null) => void) => (
    <InputNumber id={id} min={1} max={100} precision={2} suffix="%" value={value ?? undefined} onChange={(v) => set(v === null || v === undefined ? null : Number(v))} style={{ width: "100%" }} />
  );

  return (
    <Modal
      open={open}
      title="Ajustar rangos"
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      okButtonProps={{ disabled: !!problem }}
      onOk={() => {
        if (!problem && low !== null && moderate !== null && high !== null && alert !== null) void save({ low, moderate, high, alert });
      }}
      onCancel={onClose}
      destroyOnHidden
    >
      <div className="ff-form-stack">
        <p className="ff-hint">{health.disclaimer}</p>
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
          <label className="ff-plan__field" htmlFor="ff-r-card">
            <span>Avisarme de una tarjeta desde</span>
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
          }}
        >
          Volver a los de siempre (20 %, 30 %, 40 % y 80 %)
        </button>
      </div>
    </Modal>
  );
}
