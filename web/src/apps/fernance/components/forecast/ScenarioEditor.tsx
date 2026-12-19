import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Input, InputNumber, Select, Switch } from "antd";
import dayjs from "dayjs";
import { useMemo, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { createScenario, previewScenario, updateScenario } from "../../api";
import { CHANGE_LABELS, HORIZONS, STRATEGY_LABELS, changeNeeds, changeProblem, cleanChange } from "../../forecast";
import type { Scenario, ScenarioChange, ScenarioChangeKind, ScenarioComparison, ScenarioPayload, StrategyMethod } from "../../types";
import { useLiveApi } from "../credit/useLiveApi";
import { MoneyInput } from "../MoneyInput";
import { ScenarioCompare } from "./ScenarioCompare";

export type DebtOption = { key: string; name: string; kind: "credit" | "card" };

const KINDS = Object.keys(CHANGE_LABELS) as ScenarioChangeKind[];
const METHODS = Object.keys(STRATEGY_LABELS) as StrategyMethod[];
const MAX_CHANGES = 30;

const blank = (kind: ScenarioChangeKind, today: string, debtKey: string | null): ScenarioChange => ({
  kind,
  debtKey,
  amount: null,
  date: today,
  endDate: null,
  eaRate: null,
  termMonths: null,
  name: null,
});

const fetcher = (p: ScenarioPayload, signal: AbortSignal) => previewScenario(p, signal);

/**
 * Armar o cambiar un escenario: lo que pasaría con un abono, una deuda nueva, un ingreso o un gasto, y (si quieres) una
 * estrategia con plata adicional. Mientras escribes, la comparación con lo de hoy. Guardarlo nunca mueve plata.
 */
export function ScenarioEditor({
  scenario,
  debts,
  onSaved,
  onCancel,
}: {
  scenario: Scenario | null;
  debts: DebtOption[];
  onSaved: (s: Scenario) => void;
  onCancel: () => void;
}) {
  const { message } = App.useApp();
  const today = todayKey();
  const [name, setName] = useState(scenario?.name ?? "");
  const [note, setNote] = useState(scenario?.note ?? "");
  const [horizon, setHorizon] = useState(scenario?.horizonMonths ?? 12);
  const [changes, setChanges] = useState<ScenarioChange[]>(() =>
    scenario ? scenario.changes.map((c) => ({ ...c })) : [debts.length ? blank("EXTRA_PAYMENT", today, debts[0].key) : blank("INCOME_ONCE", today, null)],
  );
  const [useStrategy, setUseStrategy] = useState(Boolean(scenario?.strategy));
  const [method, setMethod] = useState<StrategyMethod>(scenario?.strategy?.method ?? "AVALANCHE");
  const [extra, setExtra] = useState<number>(scenario?.strategy?.extraMonthly ?? 0);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);

  const problems = changes.map((c) => changeProblem(c, today));
  const valid = problems.every((p) => p === null) && (changes.length > 0 || useStrategy);
  const body = useMemo<ScenarioPayload>(
    () => ({
      horizonMonths: horizon,
      changes: changes.map(cleanChange),
      strategy: useStrategy ? { method, extraMonthly: extra } : null,
    }),
    [horizon, changes, useStrategy, method, extra],
  );
  const live = useLiveApi<ScenarioPayload, ScenarioComparison>(valid ? body : null, fetcher, 500);

  const setChange = (i: number, patch: Partial<ScenarioChange>) => setChanges((list) => list.map((c, k) => (k === i ? { ...c, ...patch } : c)));

  const save = async () => {
    setTried(true);
    if (!name.trim()) {
      message.error("Ponle un nombre al escenario.");
      return;
    }
    if (!valid) {
      message.error("Revisa los cambios: a alguno le falta un dato.");
      return;
    }
    setSaving(true);
    try {
      const payload = { ...body, name: name.trim(), note: note.trim() || null };
      const s = scenario ? await updateScenario(scenario.id, payload) : await createScenario(payload);
      message.success(scenario ? "Escenario actualizado" : "Escenario guardado: tus datos reales no cambian");
      onSaved(s);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar el escenario."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ff-card" aria-labelledby="ff-scen-edit-title">
      <h3 id="ff-scen-edit-title" className="ff-section-title">
        {scenario ? `Cambiar «${scenario.name}»` : "Nuevo escenario"}
      </h3>
      <div className="ff-grid2">
        <label className="ff-plan__field" htmlFor="ff-scen-name">
          <span>Nombre</span>
          <Input
            id="ff-scen-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="Abonar la prima a la tarjeta, comprar moto…"
            status={tried && !name.trim() ? "error" : undefined}
          />
        </label>
        <label className="ff-plan__field" htmlFor="ff-scen-horizon">
          <span>Mirar hasta</span>
          <Select
            id="ff-scen-horizon"
            value={horizon}
            onChange={setHorizon}
            options={HORIZONS.map((h) => ({ value: h, label: h === 1 ? "1 mes" : `${h} meses` }))}
          />
        </label>
      </div>
      <label className="ff-plan__field" htmlFor="ff-scen-note">
        <span>Nota (opcional)</span>
        <Input id="ff-scen-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      </label>

      <ol className="ff-plan__steps" aria-label="Cambios del escenario">
        {changes.map((c, i) => {
          const need = changeNeeds(c.kind);
          const problem = problems[i];
          return (
            <li key={i} className={`ff-plan__step${tried && problem ? " has-error" : ""}`}>
              <div className="ff-plan__stephead">
                <span className="ff-plan__n">{i + 1}</span>
                <Select
                  aria-label={`Tipo del cambio ${i + 1}`}
                  value={c.kind}
                  onChange={(k: ScenarioChangeKind) =>
                    setChange(i, { kind: k, ...(changeNeeds(k).debt && !c.debtKey && debts.length ? { debtKey: debts[0].key } : {}) })
                  }
                  options={KINDS.filter((k) => !changeNeeds(k).debt || debts.length > 0).map((k) => ({ value: k, label: CHANGE_LABELS[k] }))}
                  style={{ minWidth: 190 }}
                />
                <Button
                  size="small"
                  icon={<DeleteOutlined />}
                  aria-label={`Quitar el cambio ${i + 1}`}
                  onClick={() => setChanges((list) => list.filter((_, k) => k !== i))}
                />
              </div>
              <div className="ff-plan__fields">
                {need.debt && (
                  <label className="ff-plan__field ff-plan__field--wide">
                    <span>Deuda</span>
                    <Select
                      aria-label="Deuda"
                      value={c.debtKey ?? undefined}
                      onChange={(v: string) => setChange(i, { debtKey: v })}
                      options={debts.map((d) => ({ value: d.key, label: `${d.kind === "card" ? "💳" : "🏦"} ${d.name}` }))}
                      placeholder="Elige la deuda"
                    />
                  </label>
                )}
                {need.name !== "none" && (
                  <label className="ff-plan__field">
                    <span>{need.name === "required" ? "Nombre" : "Nombre (opcional)"}</span>
                    <Input
                      aria-label="Nombre del cambio"
                      value={c.name ?? ""}
                      onChange={(e) => setChange(i, { name: e.target.value })}
                      maxLength={80}
                      placeholder={c.kind === "NEW_DEBT" ? "Crédito de la moto" : c.kind.startsWith("INCOME") ? "Prima, bono…" : "Matrícula, viaje…"}
                    />
                  </label>
                )}
                {need.amount !== "none" && (
                  <label className="ff-plan__field">
                    <span>{c.kind === "NEW_DEBT" ? "Valor del crédito" : c.kind === "MONTHLY_PAYMENT" ? "Pago al mes" : "Valor"}</span>
                    <MoneyInput aria-label="Valor" prefix="$" value={c.amount ?? undefined} onChange={(v) => setChange(i, { amount: v === null || v === undefined ? null : Number(v) })} />
                  </label>
                )}
                <label className="ff-plan__field">
                  <span>{need.endDate ? "Desde" : c.kind === "NEW_DEBT" ? "Primer pago" : "Fecha"}</span>
                  <DatePicker
                    aria-label="Fecha"
                    format="D MMM YYYY"
                    value={c.date ? dayjs(c.date) : null}
                    onChange={(d) => setChange(i, { date: d ? d.format("YYYY-MM-DD") : "" })}
                    disabledDate={(d) => d.isBefore(dayjs(today), "day")}
                  />
                </label>
                {need.endDate && (
                  <label className="ff-plan__field">
                    <span>Hasta (opcional)</span>
                    <DatePicker
                      aria-label="Hasta"
                      format="D MMM YYYY"
                      value={c.endDate ? dayjs(c.endDate) : null}
                      onChange={(d) => setChange(i, { endDate: d ? d.format("YYYY-MM-DD") : null })}
                      disabledDate={(d) => d.isBefore(dayjs(c.date || today), "day")}
                    />
                  </label>
                )}
                {need.eaRate !== "none" && (
                  <label className="ff-plan__field">
                    <span>{c.kind === "RATE_CHANGE" ? "Tasa nueva (E.A.)" : "Tasa (E.A.)"}</span>
                    <InputNumber
                      aria-label="Tasa efectiva anual"
                      min={0}
                      max={1000}
                      precision={2}
                      suffix="%"
                      value={c.eaRate ?? undefined}
                      onChange={(v) => setChange(i, { eaRate: v === null || v === undefined ? null : Number(v) })}
                      style={{ width: "100%" }}
                    />
                  </label>
                )}
                {need.term !== "none" && (
                  <label className="ff-plan__field">
                    <span>Plazo (meses)</span>
                    <InputNumber
                      aria-label="Plazo en meses"
                      min={1}
                      max={600}
                      precision={0}
                      value={c.termMonths ?? undefined}
                      onChange={(v) => setChange(i, { termMonths: v === null || v === undefined ? null : Number(v) })}
                      style={{ width: "100%" }}
                    />
                  </label>
                )}
              </div>
              {problem && (tried || live.error) && (
                <p className="ff-field__error" role="alert">
                  {problem}
                </p>
              )}
              {!problem && c.kind === "PAYOFF" && <p className="ff-plan__rownote">Se paga todo lo que se deba ese día.</p>}
              {!problem && c.kind === "REFINANCE" && <p className="ff-plan__rownote">Desde esa fecha, el saldo se paga con la tasa y el plazo nuevos (cuota calculada).</p>}
            </li>
          );
        })}
      </ol>
      <Button
        icon={<PlusOutlined />}
        disabled={changes.length >= MAX_CHANGES}
        onClick={() => setChanges((list) => [...list, debts.length ? blank("EXTRA_PAYMENT", today, debts[0].key) : blank("INCOME_ONCE", today, null)])}
      >
        Agregar un cambio
      </Button>

      {debts.length > 0 && (
        <div className="ff-scen__strategy">
          <label className="ff-field--switch" htmlFor="ff-scen-strat">
            <Switch id="ff-scen-strat" size="small" checked={useStrategy} onChange={setUseStrategy} />
            <span>Repartir plata adicional cada mes con una estrategia</span>
          </label>
          {useStrategy && (
            <div className="ff-grid2">
              <label className="ff-plan__field">
                <span>Estrategia</span>
                <Select aria-label="Estrategia" value={method} onChange={setMethod} options={METHODS.map((m) => ({ value: m, label: STRATEGY_LABELS[m] }))} />
              </label>
              <label className="ff-plan__field">
                <span>Plata adicional al mes</span>
                <MoneyInput aria-label="Plata adicional al mes" allowZero prefix="$" value={extra} onChange={(v) => setExtra(v === null || v === undefined ? 0 : Number(v))} />
              </label>
            </div>
          )}
        </div>
      )}

      <span className="ff-actions">
        <Button type="primary" loading={saving} onClick={() => void save()}>
          {scenario ? "Guardar cambios" : "Guardar escenario"}
        </Button>
        <Button disabled={saving} onClick={onCancel}>
          Cancelar
        </Button>
      </span>

      <div className="ff-scen__preview" aria-live="polite">
        {!valid && changes.length === 0 && !useStrategy && <p className="ff-hint">Agrega un cambio para ver qué pasaría.</p>}
        {!valid && (changes.length > 0 || useStrategy) && problems.some((p) => p) && <p className="ff-hint">Completa los cambios para ver la comparación.</p>}
        {valid && live.loading && !live.data && <p className="ff-hint">Calculando…</p>}
        {live.error && valid && <p className="ff-note ff-note--error">{live.error}</p>}
        {valid && live.data && <ScenarioCompare data={live.data} />}
      </div>
    </section>
  );
}
