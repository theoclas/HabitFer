import { App, Button, InputNumber } from "antd";
import { useMemo, useState } from "react";
import { apiErrorMessage } from "../../../habitfer/format";
import { computeCapacity, savePlanningSettings } from "../../api";
import { formatMoney } from "../../money";
import type { Capacity, CapacityPayload, CapacitySource, PlanningSettings } from "../../types";
import { useLiveApi } from "../credit/useLiveApi";
import { MoneyInput } from "../MoneyInput";

type MoneyKey = "essential" | "family" | "minSavings" | "reserve";
const FIELDS: { key: MoneyKey; label: string; hint: string }[] = [
  { key: "essential", label: "Gastos esenciales al mes", hint: "Vivienda, comida, servicios, transporte…" },
  { key: "family", label: "Responsabilidades familiares", hint: "Lo que das para tu familia" },
  { key: "minSavings", label: "Ahorro mínimo", hint: "Lo que no quieres dejar de ahorrar" },
  { key: "reserve", label: "Reserva de seguridad", hint: "Un colchón para imprevistos" },
];
const SOURCE_TEXT: Record<CapacitySource, string> = {
  INPUT: "lo que escribiste",
  SETTING: "guardado",
  ESTIMATE: "calculado con tus fijos",
};
const SETTING_KEY: Record<MoneyKey, "essentialMonthly" | "familyMonthly" | "minSavingsMonthly" | "reserveMonthly"> = {
  essential: "essentialMonthly",
  family: "familyMonthly",
  minSavings: "minSavingsMonthly",
  reserve: "reserveMonthly",
};

/**
 * Capacidad de endeudamiento: dos márgenes (por carga y por flujo de caja) y se usa el más prudente. Si quieres, cuánto
 * crédito cabría con una tasa y un plazo. Es una estimación personal: no inventa puntajes ni probabilidades.
 */
export function CapacityCard({ initial, settings, onSaved }: { initial: Capacity; settings: PlanningSettings; onSaved: () => void }) {
  const { message } = App.useApp();
  const [over, setOver] = useState<Partial<Record<MoneyKey, number>>>({});
  const [limitPct, setLimitPct] = useState<number | null>(null);
  const [eaRate, setEaRate] = useState<number | null>(null);
  const [term, setTerm] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const payload = useMemo<CapacityPayload | null>(() => {
    const p: CapacityPayload = { ...over };
    if (limitPct !== null) p.limitPct = limitPct;
    if (eaRate !== null && term !== null) {
      p.eaRate = eaRate;
      p.termMonths = term;
    }
    return Object.keys(p).length ? p : null;
  }, [over, limitPct, eaRate, term]);

  const live = useLiveApi(payload, computeCapacity);
  const c = payload ? (live.data ?? initial) : initial;
  const changed = Object.keys(over).length > 0 || limitPct !== null;
  const hasSaved = settings.essentialMonthly !== null || settings.familyMonthly !== null || settings.minSavingsMonthly !== null || settings.reserveMonthly !== null || settings.capacityLimitPct !== 35;

  const save = async (reset: boolean) => {
    setSaving(true);
    try {
      if (reset)
        await savePlanningSettings({ capacityLimitPct: 35, essentialMonthly: null, familyMonthly: null, minSavingsMonthly: null, reserveMonthly: null });
      else {
        const body: Record<string, number> = {};
        for (const f of FIELDS) if (over[f.key] !== undefined) body[SETTING_KEY[f.key]] = over[f.key] as number;
        if (limitPct !== null) body.capacityLimitPct = limitPct;
        await savePlanningSettings(body);
      }
      message.success(reset ? "Volví a lo calculado" : "Guardado: la salud y las metas usan estos valores");
      setOver({});
      setLimitPct(null);
      onSaved();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar."));
    } finally {
      setSaving(false);
    }
  };

  const binding = c.binding === "LOAD" ? "lo limita tu carga" : "lo limita tu flujo de caja";

  return (
    <section className="ff-card" aria-labelledby="ff-cap-title">
      <div className="ff-card__head">
        <h3 id="ff-cap-title" className="ff-section-title">
          ¿Cuánto más puedes deber?
        </h3>
      </div>
      <p className="ff-hint">
        Dos márgenes: uno por carga (que tus cuotas no pasen del {c.inputs.limitPct} % de tus ingresos fijos) y otro por flujo de caja (lo que te queda
        después de lo esencial, la familia, tus cuotas, el ahorro mínimo y la reserva). Se usa el más prudente.
      </p>
      <div className="ff-capacity">
        <div className="ff-capacity__hero">
          <span className="ff-solve__label">Tu margen prudente</span>
          <span className="ff-solve__big">{formatMoney(c.margin)} al mes</span>
          <span className="ff-chip ff-chip--gold">{binding}</span>
          {live.loading && <span className="ff-hint">Recalculando…</span>}
        </div>
        <dl className="ff-sums">
          <div>
            <dt>Por carga</dt>
            <dd>{formatMoney(c.byLoad.margin)}</dd>
          </div>
          <div>
            <dt>Por flujo de caja</dt>
            <dd>{formatMoney(c.byCashflow.margin)}</dd>
          </div>
          <div>
            <dt>Ingresos fijos</dt>
            <dd>{formatMoney(c.inputs.income)}</dd>
          </div>
          <div>
            <dt>Cuotas de hoy</dt>
            <dd>{formatMoney(c.inputs.payments)}</dd>
          </div>
        </dl>
        {c.loan && (
          <p className="ff-cta">
            <span>
              Con {String(c.loan.eaRate).replace(".", ",")} % E.A. a {c.loan.termMonths} meses, una cuota de {formatMoney(c.margin)} alcanza para un crédito de hasta{" "}
              <b>{formatMoney(c.loan.amount)}</b> (estimado).
            </span>
          </p>
        )}
        <ol className="ff-compare__notes">
          {c.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        {c.warnings.map((w) => (
          <p key={w} className="ff-note ff-note--warning">
            {w}
          </p>
        ))}
        {live.error && <p className="ff-note ff-note--error">{live.error}</p>}
      </div>

      <details className="ff-terms__more">
        <summary>Cambiar los valores</summary>
        <div className="ff-capacity__form">
          <label className="ff-plan__field" htmlFor="ff-cap-limit">
            <span>Carga máxima que aceptas</span>
            <InputNumber
              id="ff-cap-limit"
              min={1}
              max={100}
              precision={2}
              suffix="%"
              value={limitPct ?? c.inputs.limitPct}
              onChange={(v) => setLimitPct(v === null || v === undefined ? null : Number(v))}
              style={{ width: "100%" }}
            />
          </label>
          {FIELDS.map((f) => (
            <label key={f.key} className="ff-plan__field" htmlFor={`ff-cap-${f.key}`}>
              <span>
                {f.label} <small>({over[f.key] !== undefined ? "lo que escribiste" : SOURCE_TEXT[c.sources[f.key]]})</small>
              </span>
              <MoneyInput
                id={`ff-cap-${f.key}`}
                allowZero
                prefix="$"
                placeholder={f.hint}
                value={over[f.key] ?? c.inputs[f.key]}
                onChange={(v) =>
                  setOver((o) => {
                    const next = { ...o };
                    if (v === null || v === undefined) delete next[f.key];
                    else next[f.key] = Number(v);
                    return next;
                  })
                }
              />
            </label>
          ))}
          <div className="ff-capacity__loan">
            <span className="ff-field__label">¿Cuánto crédito cabe? (opcional)</span>
            <div className="ff-grid2">
              <label className="ff-plan__field" htmlFor="ff-cap-rate">
                <span>Tasa E.A.</span>
                <InputNumber
                  id="ff-cap-rate"
                  min={0}
                  max={1000}
                  precision={2}
                  suffix="%"
                  value={eaRate ?? undefined}
                  onChange={(v) => setEaRate(v === null || v === undefined ? null : Number(v))}
                  style={{ width: "100%" }}
                />
              </label>
              <label className="ff-plan__field" htmlFor="ff-cap-term">
                <span>Plazo (meses)</span>
                <InputNumber
                  id="ff-cap-term"
                  min={1}
                  max={600}
                  precision={0}
                  value={term ?? undefined}
                  onChange={(v) => setTerm(v === null || v === undefined ? null : Number(v))}
                  style={{ width: "100%" }}
                />
              </label>
            </div>
          </div>
          <span className="ff-actions">
            <Button type="primary" disabled={!changed} loading={saving} onClick={() => void save(false)}>
              Guardar estos valores
            </Button>
            {hasSaved && (
              <Button disabled={saving} onClick={() => void save(true)}>
                Volver a lo calculado
              </Button>
            )}
          </span>
        </div>
      </details>
      {/* El aviso de que no es un puntaje ni una aprobación llega siempre en `warnings`, arriba. */}
    </section>
  );
}
