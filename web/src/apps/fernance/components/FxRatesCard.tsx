import { CloudDownloadOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Input, InputNumber, Modal, Segmented, Skeleton } from "antd";
import dayjs from "dayjs";
import { useCallback, useEffect, useState } from "react";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { deleteFxRate, fetchFxRates, fetchTrm, fxScenarios, saveFxRate } from "../api";
import { useFinanceContext } from "../context/FinanceContext";
import { formatMoney, formatMoneyIn, fullDate } from "../money";
import { FX_SOURCE_LABELS, type FxRatesResponse, type FxScenariosResponse, type PickedRate } from "../types";
import { FfHelp } from "./FfHelp";

type Foreign = "USD" | "EUR";
const NAMES: Record<Foreign, string> = { USD: "dólar", EUR: "euro" };

/** De dónde sale una tasa: «TRM oficial del 19 de diciembre de 2026». */
const rateOrigin = (r: PickedRate) => `${FX_SOURCE_LABELS[r.source]}, ${fullDate(r.date)}${r.approximate ? " (la más cercana)" : ""}`;

/**
 * Las tasas de cambio: la de referencia (la TRM o la que escribas) para pasar a pesos lo que tienes en dólares o euros, y
 * la de presupuesto, con la que planeas. Cada movimiento entre monedas guarda su propia tasa: cambiar estas no toca el
 * pasado.
 */
export function FxRatesCard() {
  const { message, modal } = App.useApp();
  const { bumpData, dataVersion } = useFinanceContext();
  const [data, setData] = useState<FxRatesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState<{ open: boolean; currency: Foreign; source: "MANUAL" | "BUDGET"; date: string; rate: number | null; note: string }>({
    open: false,
    currency: "USD",
    source: "MANUAL",
    date: todayKey(),
    rate: null,
    note: "",
  });
  const [calc, setCalc] = useState<{ currency: Foreign; amount: number | null; result: FxScenariosResponse | null; error: string | null }>({
    currency: "USD",
    amount: null,
    result: null,
    error: null,
  });

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await fetchFxRates());
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudieron cargar las tasas."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const trm = async () => {
    setBusy("trm");
    try {
      const r = await fetchTrm();
      message.success(`TRM del ${fullDate(r.date)}: ${formatMoney(r.rate, true)} por dólar`);
      await load();
      bumpData();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo traer la TRM. Escribe la tasa a mano."));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!form.rate || form.rate <= 0) return;
    setBusy("save");
    try {
      await saveFxRate({ currency: form.currency, date: form.date, rate: form.rate, source: form.source, note: form.note.trim() || undefined });
      message.success("Tasa guardada");
      setForm((f) => ({ ...f, open: false, rate: null, note: "" }));
      await load();
      bumpData();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar la tasa"));
    } finally {
      setBusy(null);
    }
  };

  const remove = (id: string) =>
    modal.confirm({
      title: "¿Borrar esta tasa?",
      content: "Los movimientos ya anotados conservan su propia tasa: solo cambia cómo se pasan a pesos los saldos de ahora.",
      okText: "Borrar",
      okType: "danger",
      cancelText: "Cancelar",
      onOk: async () => {
        try {
          await deleteFxRate(id);
          message.success("Tasa borrada");
          await load();
          bumpData();
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo borrar"));
        }
      },
    });

  const runCalc = async () => {
    if (!calc.amount || calc.amount <= 0) return;
    setBusy("calc");
    try {
      const result = await fxScenarios({ amount: calc.amount, currency: calc.currency });
      setCalc((c) => ({ ...c, result, error: null }));
    } catch (err) {
      setCalc((c) => ({ ...c, result: null, error: apiErrorMessage(err, "No se pudo calcular.") }));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="ff-card" aria-labelledby="ff-fx-title">
      <div className="ff-card__head">
        <h2 id="ff-fx-title" className="ff-section-title">
          Dólares y euros
        </h2>
        <span className="ff-actions">
          <Button size="small" icon={<CloudDownloadOutlined />} loading={busy === "trm"} onClick={() => void trm()}>
            Traer la TRM
          </Button>
          <Button size="small" icon={<PlusOutlined />} onClick={() => setForm((f) => ({ ...f, open: true }))}>
            Escribir una tasa
          </Button>
        </span>
      </div>
      <p className="ff-hint">
        Con estas tasas FerFinance pasa a pesos lo que tienes en otras monedas. La TRM <FfHelp term="trm" /> se descarga de datos.gov.co: solo baja el
        número, no se envía nada tuyo. La de presupuesto <FfHelp term="tasaPresupuesto" /> es la que tú eliges para planear.
      </p>
      {error && (
        <p className="ff-note ff-note--error">
          {error}{" "}
          <Button size="small" onClick={() => void load()}>
            Reintentar
          </Button>
        </p>
      )}
      {!data && !error && <Skeleton active paragraph={{ rows: 3 }} />}
      {data && (
        <>
          <div className="ff-fxsum">
            {data.summary
              .filter((s) => s.currency === "USD" || data.currenciesInUse.includes(s.currency) || s.reference || s.budget)
              .map((s) => (
                <div key={s.currency} className="ff-fxsum__item">
                  <span className="ff-fxsum__label">
                    1 {NAMES[s.currency]} ({s.currency})
                  </span>
                  <b className="ff-fxsum__value">{s.reference ? formatMoney(s.reference.rate, true) : "Sin tasa"}</b>
                  {s.reference && <span className="ff-hint">{rateOrigin(s.reference)}</span>}
                  <span className="ff-hint">
                    Para planear: {s.budget ? `${formatMoney(s.budget.rate, true)} (${rateOrigin(s.budget).toLowerCase()})` : "la misma"}
                  </span>
                </div>
              ))}
          </div>
          {data.currenciesInUse.some((c) => c !== "COP" && !data.summary.find((s) => s.currency === c)?.reference) && (
            <p className="ff-note ff-note--warning">
              Tienes cuentas en otra moneda sin tasa: trae la TRM o escribe una tasa para que se sumen a tus pesos.
            </p>
          )}
          {data.rates.length > 0 && (
            <ul className="ff-budget__lines">
              {data.rates.slice(0, 8).map((r) => (
                <li key={r.id}>
                  <span>
                    {fullDate(r.date)} · {r.currency} · {FX_SOURCE_LABELS[r.source]}
                    {r.note && r.note !== FX_SOURCE_LABELS[r.source] ? ` · ${r.note}` : ""}
                  </span>
                  <span className="ff-actions">
                    <b>{formatMoney(r.rate, true)}</b>
                    <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Borrar la tasa (${FX_SOURCE_LABELS[r.source]}, ${r.currency}) del ${fullDate(r.date)}`} onClick={() => remove(r.id)} />
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="ff-fxcalc">
            <h3 className="ff-budget__title">¿Cuánto son en pesos?</h3>
            <div className="ff-actions">
              <Segmented
                aria-label="Moneda"
                value={calc.currency}
                onChange={(v) => setCalc((c) => ({ ...c, currency: v as Foreign, result: null }))}
                options={[
                  { value: "USD", label: "USD" },
                  { value: "EUR", label: "EUR" },
                ]}
              />
              <InputNumber
                aria-label="Valor en la otra moneda"
                min={0.01}
                precision={2}
                decimalSeparator=","
                value={calc.amount ?? undefined}
                onChange={(v) => setCalc((c) => ({ ...c, amount: v ?? null, result: null }))}
                onPressEnter={() => void runCalc()}
                placeholder="Ej.: 120"
                style={{ width: 140 }}
              />
              <Button onClick={() => void runCalc()} loading={busy === "calc"} disabled={!calc.amount}>
                Calcular
              </Button>
            </div>
            {calc.error && <p className="ff-note ff-note--error">{calc.error}</p>}
            {calc.result && (
              <ul className="ff-budget__lines">
                {calc.result.scenarios.map((s) => (
                  <li key={s.label}>
                    <span>
                      {s.label} ({formatMoney(s.rate, true)})
                    </span>
                    <b>
                      {formatMoneyIn(s.base, "COP")}
                      {Number(s.difference) !== 0 ? ` (${Number(s.difference) > 0 ? "+" : "−"}${formatMoneyIn(Math.abs(Number(s.difference)), "COP")})` : ""}
                    </b>
                  </li>
                ))}
              </ul>
            )}
            {calc.result && calc.result.scenarios.length > 1 && (
              <p className="ff-hint">Entre paréntesis: la diferencia frente a «{calc.result.scenarios[0].label.toLowerCase()}».</p>
            )}
            {calc.result && calc.result.scenarios.length === 0 && <p className="ff-hint">Sin tasa para {calc.currency}: trae la TRM o escribe una.</p>}
          </div>
        </>
      )}

      <Modal
        open={form.open}
        title="Escribir una tasa"
        okText="Guardar"
        cancelText="Cancelar"
        okButtonProps={{ disabled: !form.rate || form.rate <= 0, loading: busy === "save" }}
        onOk={() => void save()}
        onCancel={() => setForm((f) => ({ ...f, open: false }))}
        destroyOnHidden
      >
        <div className="ff-form-stack">
          <Segmented
            block
            aria-label="Qué tasa es"
            value={form.source}
            onChange={(v) => setForm((f) => ({ ...f, source: v as "MANUAL" | "BUDGET" }))}
            options={[
              { value: "MANUAL", label: "La de un día (referencia)" },
              { value: "BUDGET", label: "De presupuesto" },
            ]}
          />
          <p className="ff-hint">
            {form.source === "MANUAL"
              ? "La tasa a la que estaba la moneda ese día (por ejemplo, la que te dio el banco)."
              : "La tasa con la que quieres planear desde esa fecha (puede ser futura). No cambia lo ya anotado."}
          </p>
          <Segmented
            block
            aria-label="Moneda"
            value={form.currency}
            onChange={(v) => setForm((f) => ({ ...f, currency: v as Foreign }))}
            options={[
              { value: "USD", label: "Dólar" },
              { value: "EUR", label: "Euro" },
            ]}
          />
          <DatePicker
            aria-label="Fecha"
            value={dayjs(form.date)}
            onChange={(d) => d && setForm((f) => ({ ...f, date: d.format("YYYY-MM-DD") }))}
            format="D MMM YYYY"
            allowClear={false}
            style={{ width: "100%" }}
          />
          <span className="ff-field__label">Pesos por 1 {NAMES[form.currency]}</span>
          <InputNumber
            aria-label={`Pesos por 1 ${NAMES[form.currency]}`}
            prefix="$"
            min={1}
            precision={2}
            decimalSeparator=","
            value={form.rate ?? undefined}
            onChange={(v) => setForm((f) => ({ ...f, rate: v ?? null }))}
            style={{ width: "100%" }}
            placeholder="Ej.: 4.100"
          />
          <Input value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="Nota (opcional)" aria-label="Nota" maxLength={120} />
        </div>
      </Modal>
    </section>
  );
}
