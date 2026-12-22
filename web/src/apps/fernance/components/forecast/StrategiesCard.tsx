import { ArrowDownOutlined, ArrowUpOutlined } from "@ant-design/icons";
import { App, Button, Segmented, Skeleton, Slider, Switch } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiErrorMessage } from "../../../habitfer/format";
import { compareStrategies, savePlanningSettings } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { STRATEGY_HINTS, STRATEGY_LABELS, WEIGHT_LABELS, moveKey, syncOrder } from "../../forecast";
import { formatMoney, formatMoneyIn, monthYear } from "../../money";
import type { StrategiesPayload, StrategiesResponse, StrategyMethod, StrategySummary, StrategyWeights } from "../../types";
import { useLiveApi } from "../credit/useLiveApi";
import { MoneyInput } from "../MoneyInput";

const METHODS: StrategyMethod[] = ["AVALANCHE", "SNOWBALL", "CASHFLOW", "CUSTOM", "COMBINED"];
const WEIGHT_KEYS = Object.keys(WEIGHT_LABELS) as (keyof StrategyWeights)[];

type Live = { body: StrategiesPayload; v: number };
const fetcher = (p: Live, signal: AbortSignal) => compareStrategies(p.body, signal);

function rows(s: StrategySummary) {
  return [
    { label: "Sin deudas el", value: s.debtFreeDate ? monthYear(s.debtFreeDate) : "No termina" },
    { label: "Intereses que pagas", value: formatMoney(s.totalInterest) },
    { label: "Te ahorras", value: Number(s.interestSaved) > 0 ? formatMoney(s.interestSaved) : "—", strong: true },
    { label: "Terminas antes", value: s.monthsEarlier ? `${s.monthsEarlier} ${s.monthsEarlier === 1 ? "mes" : "meses"}` : "—" },
    { label: "Plata libre en 6 meses", value: `${formatMoney(s.freed6)}/mes` },
    { label: "Plata libre en 12 meses", value: `${formatMoney(s.freed12)}/mes` },
  ];
}

/**
 * Estrategias de pago con el mismo presupuesto: avalancha, bola de nieve, liberar flujo de caja, personalizada y
 * combinada. Primero se cubren los pagos de todas las deudas; la plata adicional va según la estrategia. El porqué va
 * con números. Nada de esto mueve plata.
 */
export function StrategiesCard() {
  const { message } = App.useApp();
  const { dataVersion } = useFinanceContext();
  const [ready, setReady] = useState(false);
  const [extra, setExtra] = useState(0);
  const [rollover, setRollover] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [weights, setWeights] = useState<StrategyWeights | null>(null);
  const [picked, setPicked] = useState<StrategyMethod>("AVALANCHE");
  const [saving, setSaving] = useState(false);
  const [first, setFirst] = useState<StrategiesResponse | null>(null);
  const [firstError, setFirstError] = useState<string | null>(null);

  // La primera vez se pide sin opciones: la API arranca con tu estrategia guardada.
  const loadFirst = useCallback(async () => {
    try {
      setFirstError(null);
      const d = await compareStrategies({});
      setFirst(d);
      setExtra(d.extraMonthly);
      setRollover(d.rollover);
      setOrder(syncOrder(d.customOrder, d.debts.map((x) => x.key)));
      setWeights(d.weights);
      setPicked(d.chosen ?? d.recommended ?? "AVALANCHE");
      setReady(true);
    } catch (err) {
      setFirstError(apiErrorMessage(err, "No se pudieron comparar las estrategias."));
    }
  }, []);

  useEffect(() => {
    setReady(false);
    void loadFirst();
  }, [loadFirst, dataVersion]);

  const live = useLiveApi<Live, StrategiesResponse>(
    useMemo(() => (ready ? { body: { extraMonthly: extra, rollover, customOrder: order, weights }, v: dataVersion } : null), [ready, extra, rollover, order, weights, dataVersion]),
    fetcher,
  );
  const data = live.data ?? first;

  if (firstError)
    return (
      <section className="ff-card">
        <p className="ff-note ff-note--error">
          {firstError}{" "}
          <Button size="small" onClick={() => void loadFirst()}>
            Reintentar
          </Button>
        </p>
      </section>
    );
  if (!data) return <Skeleton active paragraph={{ rows: 5 }} />;
  if (data.debts.length === 0) return null;

  const chosen = data.chosen;
  const isChosen = chosen === picked;
  const detail = data.strategies.find((s) => s.method === picked) ?? data.strategies[0];
  const names = new Map(data.debts.map((d) => [d.key, d.name]));
  const all = [data.current, ...data.strategies];

  const save = async (clear: boolean) => {
    setSaving(true);
    try {
      await savePlanningSettings({ strategy: clear ? null : { method: picked, extraMonthly: extra, rollover, customOrder: order, weights } });
      message.success(clear ? "Ya no tienes una estrategia guardada" : "Guardada: la próxima vez arranca así y la puedes usar en tus escenarios");
      await loadFirst();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar la estrategia."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ff-card" aria-labelledby="ff-strat-title">
      <div className="ff-card__head">
        <h2 id="ff-strat-title" className="ff-section-title">
          Estrategias para pagar tus deudas
        </h2>
        {live.loading && <span className="ff-hint">Recalculando…</span>}
      </div>
      <p className="ff-hint">
        Todas con el mismo presupuesto: primero se cubren los pagos de todas tus deudas y la plata adicional va según la estrategia. No uses plata que
        necesitas para lo esencial.
      </p>
      <div className="ff-strat__inputs">
        <label className="ff-plan__field" htmlFor="ff-strat-extra">
          <span>Plata adicional al mes</span>
          <MoneyInput id="ff-strat-extra" allowZero prefix="$" value={extra} onChange={(v) => setExtra(v === null || v === undefined ? 0 : Number(v))} />
        </label>
        <label className="ff-field--switch" htmlFor="ff-strat-roll">
          <Switch id="ff-strat-roll" checked={rollover} onChange={setRollover} size="small" />
          <span>Al terminar una deuda, lo que le pagabas pasa a la siguiente</span>
        </label>
      </div>

      <div className="ff-compare">
        <p className="ff-compare__swipe ff-hint">Desliza la tabla para ver todas las estrategias →</p>
        <table className="ff-compare__table ff-compare__table--strat">
          <thead>
            <tr>
              <th scope="col">
                <span className="ff-sr">Dato</span>
              </th>
              {all.map((s) => (
                <th key={s.method} scope="col" className={s.method === picked ? "is-picked" : undefined}>
                  {s.method === "CURRENT" ? "Como vas" : STRATEGY_LABELS[s.method]}
                  {s.method === data.recommended && <span className="ff-chip ff-chip--ok">Recomendada</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows(data.current).map((r, k) => (
              <tr key={r.label} className={r.strong ? "is-strong" : undefined}>
                <th scope="row">{r.label}</th>
                {all.map((s) => (
                  <td key={s.method} className={s.method === picked ? "is-picked" : undefined}>
                    {rows(s)[k].value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.recommended && (
        <p className="ff-hint">
          Recomendada: <b>{STRATEGY_LABELS[data.recommended]}</b>, la que menos intereses te cobra con este presupuesto (si empatan, la que termina antes).
        </p>
      )}

      {/* Cinco nombres no caben en un teléfono: se deslizan (como las secciones de Planear). */}
      <div className="ff-tabscroll">
        <Segmented
          aria-label="Ver una estrategia"
          className="ff-tabs ff-tabs--scroll"
          value={picked}
          onChange={(v) => setPicked(v as StrategyMethod)}
          options={METHODS.map((m) => ({ value: m, label: STRATEGY_LABELS[m] }))}
        />
      </div>
      <div className="ff-strat__detail">
        <p className="ff-hint">{STRATEGY_HINTS[picked]}</p>
        {picked === "CUSTOM" && (
          <ol className="ff-strat__order" aria-label="Tu orden">
            {order.map((k, idx) => (
              <li key={k}>
                <span>{names.get(k) ?? k}</span>
                <span className="ff-actions">
                  <Button size="small" icon={<ArrowUpOutlined />} aria-label={`Subir ${names.get(k) ?? ""}`} disabled={idx === 0} onClick={() => setOrder((o) => moveKey(o, k, -1))} />
                  <Button
                    size="small"
                    icon={<ArrowDownOutlined />}
                    aria-label={`Bajar ${names.get(k) ?? ""}`}
                    disabled={idx === order.length - 1}
                    onClick={() => setOrder((o) => moveKey(o, k, 1))}
                  />
                </span>
              </li>
            ))}
          </ol>
        )}
        {picked === "COMBINED" && weights && (
          <div className="ff-strat__weights">
            {WEIGHT_KEYS.map((k) => (
              <label key={k} className="ff-plan__field">
                <span>
                  {WEIGHT_LABELS[k]}: <b>{weights[k]}</b>
                </span>
                <Slider min={0} max={5} step={1} value={weights[k]} onChange={(v) => setWeights((w) => (w ? { ...w, [k]: v } : w))} ariaLabelForHandle={WEIGHT_LABELS[k]} />
              </label>
            ))}
          </div>
        )}
        {detail && (
          <>
            {detail.order.length > 0 && (
              <p className="ff-strat__seq">
                <b>Orden:</b> {detail.order.map((o, k) => `${k + 1}. ${o.name}`).join(" → ")}
              </p>
            )}
            <ul className="ff-compare__notes">
              {detail.explanation.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
            {detail.timeline.length > 0 && (
              <ol className="ff-plantimeline">
                {detail.timeline.map((t) => (
                  <li key={t.key}>
                    <b>{t.payoffDate ? monthYear(t.payoffDate) : "No termina"}</b>: {t.name}
                  </li>
                ))}
              </ol>
            )}
            {Number(detail.unused) > 0 && <p className="ff-hint">Sobran {formatMoney(detail.unused)} de la plata adicional: ya no hay deuda en qué usarlos.</p>}
          </>
        )}
        <span className="ff-actions">
          {isChosen ? <span className="ff-chip ff-chip--ok">Es tu estrategia</span> : null}
          <Button type={isChosen ? "default" : "primary"} loading={saving} onClick={() => void save(false)}>
            {isChosen ? "Guardar los cambios" : "Usar esta estrategia"}
          </Button>
          {chosen && (
            <Button disabled={saving} onClick={() => void save(true)}>
              Dejar de usarla
            </Button>
          )}
        </span>
      </div>

      <details className="ff-terms__more">
        <summary>Las deudas que se comparan ({data.debts.length})</summary>
        <ul className="ff-strat__debts">
          {data.debts.map((d) => (
            <li key={d.key}>
              <span>
                {d.kind === "card" ? "💳 " : "🏦 "}
                {d.name}
                {d.shared ? <span className="ff-chip">compartida</span> : null}
              </span>
              <span className="ff-row__meta">
                Debes {formatMoneyIn(d.balance, "COP")} · {d.rateLabel ?? "sin tasa"} ·{" "}
                {d.oneTime ? `un solo pago de ${formatMoneyIn(d.obligation, "COP")}` : `paga ${formatMoneyIn(d.obligation, "COP")}/mes`}
                {d.payoffDate ? ` · termina en ${monthYear(d.payoffDate)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </details>
      {/* Los avisos de tus planes (planNotes) ya salen en «Tus planes», arriba. */}
      {data.notes.map((t) => (
        <p key={t} className="ff-note">
          {t}
        </p>
      ))}
      {live.error && <p className="ff-note ff-note--error">{live.error}</p>}
    </section>
  );
}
