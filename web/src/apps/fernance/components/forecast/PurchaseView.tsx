import { DeleteOutlined, PlusOutlined, SaveOutlined } from "@ant-design/icons";
import { App, Button, Input, InputNumber, Segmented, Skeleton } from "antd";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { apiErrorMessage } from "../../../habitfer/format";
import { createPurchase, deletePurchase, fetchPurchases, previewPurchase, previewSavedPurchase, updatePurchase } from "../../api";
import { formatMoney, formatMoneyShort, fullDate, keepMoneyTogether, monthYear, toAmount } from "../../money";
import type { PurchaseInputs, PurchaseOption, PurchasePreview, PurchaseVariant, PurchaseVerdict, SavedPurchase } from "../../types";
import { ACTIVE_DOT, AXIS_TICK, ChartFrame, Tip, type LegendItem } from "../credit/CreditCharts";
import { PercentInput } from "../credit/PercentInput";
import { MoneyInput } from "../MoneyInput";

/**
 * «¿Puedo permitirme esta compra?» (sección 21). Lo que escribes se cruza con tu proyección (ingresos, fijos, cuotas,
 * tarjetas y planes) en seis opciones: comprar ahora, en 3 o 6 meses, con más cuota inicial, de contado o no comprar.
 * Todo lo calcula la API; nada de esto guarda movimientos ni cambia tus cuentas.
 */

type Horizon = 12 | 24 | 36;
type Form = {
  name: string;
  price: number | null;
  downPayment: number | null;
  eaPercent: number | null;
  termMonths: number | null;
  insurance: number | null;
  fuel: number | null;
  maintenance: number | null;
  parking: number | null;
  otherMonthly: number | null;
  soat: number | null;
  taxes: number | null;
  replacedMonthly: number | null;
  altDownPayment: number | null;
  horizonMonths: Horizon;
};

const EMPTY: Form = {
  name: "",
  price: null,
  downPayment: 0,
  eaPercent: null,
  termMonths: null,
  insurance: null,
  fuel: null,
  maintenance: null,
  parking: null,
  otherMonthly: null,
  soat: null,
  taxes: null,
  replacedMonthly: null,
  altDownPayment: null,
  horizonMonths: 24,
};

const COST_FIELDS: { key: keyof Form; label: string; hint: string }[] = [
  { key: "insurance", label: "Seguro", hint: "al mes" },
  { key: "fuel", label: "Gasolina o energía", hint: "al mes" },
  { key: "maintenance", label: "Mantenimiento", hint: "al mes" },
  { key: "parking", label: "Parqueadero", hint: "al mes" },
  { key: "otherMonthly", label: "Otros costos", hint: "al mes" },
  { key: "soat", label: "SOAT", hint: "al año" },
  { key: "taxes", label: "Impuestos", hint: "al año" },
  { key: "replacedMonthly", label: "Lo que dejas de gastar", hint: "al mes, en transporte u otro gasto que reemplaza" },
];

const VERDICT: Record<PurchaseVerdict, { label: string; tone: "good" | "warn" | "bad" }> = {
  BUY_NOW: { label: "Puedes comprar ahora", tone: "good" },
  MORE_DOWN: { label: "Con más cuota inicial", tone: "warn" },
  WAIT: { label: "Mejor esperar", tone: "warn" },
  CASH: { label: "Mejor de contado", tone: "warn" },
  TIGHT: { label: "Muy justo", tone: "warn" },
  NOT_YET: { label: "Todavía no", tone: "bad" },
  FIX_FIRST: { label: "Primero ordena tu plata", tone: "bad" },
};

const formOf = (i: PurchaseInputs): Form => ({ ...EMPTY, ...i, horizonMonths: (i.horizonMonths ?? 24) as Horizon });

/** Lo que va a la API, o el primer dato que falta (la API lo vuelve a revisar todo). */
function inputsOf(f: Form): PurchaseInputs | string {
  if (!f.name.trim()) return "Escribe qué quieres comprar.";
  if (!f.price || f.price <= 0) return "Escribe el precio.";
  const down = f.downPayment ?? 0;
  if (down > f.price) return "La cuota inicial no puede pasar del precio.";
  const financed = f.price - down > 0;
  if (financed && f.eaPercent === null) return "Escribe la tasa del crédito (E.A.) o pon de cuota inicial el precio completo.";
  if (financed && !f.termMonths) return "Escribe a cuántos meses lo financiarías.";
  return {
    name: f.name.trim(),
    price: f.price,
    downPayment: down,
    eaPercent: financed ? f.eaPercent : null,
    termMonths: financed ? f.termMonths : null,
    insurance: f.insurance,
    fuel: f.fuel,
    maintenance: f.maintenance,
    parking: f.parking,
    otherMonthly: f.otherMonthly,
    soat: f.soat,
    taxes: f.taxes,
    replacedMonthly: f.replacedMonthly,
    altDownPayment: f.altDownPayment,
    horizonMonths: f.horizonMonths,
  };
}

export function PurchaseView() {
  const { message, modal } = App.useApp();
  const [form, setForm] = useState<Form>(EMPTY);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedPurchase[] | null>(null);
  const [result, setResult] = useState<{ key: string; data: PurchasePreview } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSaved = useCallback(async () => {
    try {
      setSaved(await fetchPurchases());
    } catch {
      setSaved([]);
    }
  }, []);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));
  const inputs = useMemo(() => inputsOf(form), [form]);
  const key = typeof inputs === "string" ? null : JSON.stringify(inputs);
  const stale = Boolean(result && key !== result.key);
  const financed = (form.price ?? 0) - (form.downPayment ?? 0);
  const hasCosts = COST_FIELDS.some((c) => (form[c.key] as number | null) !== null) || form.altDownPayment !== null;

  const calc = async (e?: FormEvent) => {
    e?.preventDefault();
    if (typeof inputs === "string") {
      setError(inputs);
      return;
    }
    setBusy("calc");
    setError(null);
    try {
      setResult({ key: JSON.stringify(inputs), data: await previewPurchase(inputs) });
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo calcular."));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (typeof inputs === "string") {
      setError(inputs);
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const p = savedId ? await updatePurchase(savedId, inputs) : await createPurchase(inputs);
      setSavedId(p.id);
      message.success(savedId ? "Cambios guardados." : "Compra guardada: la encuentras arriba para volver a mirarla.");
      await loadSaved();
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo guardar."));
    } finally {
      setBusy(null);
    }
  };

  const open = async (p: SavedPurchase) => {
    setBusy(p.id);
    setError(null);
    setForm(formOf(p.inputs));
    setSavedId(p.id);
    try {
      const data = await previewSavedPurchase(p.id);
      const again = inputsOf(formOf(p.inputs));
      setResult({ key: typeof again === "string" ? "" : JSON.stringify(again), data });
    } catch (err) {
      setResult(null);
      setError(apiErrorMessage(err, "No se pudo calcular esa compra."));
    } finally {
      setBusy(null);
    }
  };

  const remove = (p: SavedPurchase) => {
    modal.confirm({
      title: `¿Borrar «${p.name}»?`,
      content: "Solo se borra esta simulación guardada: no toca tus cuentas ni tus movimientos.",
      okText: "Borrar",
      okType: "danger",
      cancelText: "Volver",
      onOk: async () => {
        try {
          await deletePurchase(p.id);
          if (savedId === p.id) setSavedId(null);
          message.success("Simulación borrada.");
          await loadSaved();
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo borrar."));
        }
      },
    });
  };

  const startNew = () => {
    setForm(EMPTY);
    setSavedId(null);
    setResult(null);
    setError(null);
  };

  return (
    <div className="ff-buy">
      <section className="ff-card" aria-labelledby="ff-buy-title">
        <div className="ff-card__head">
          <h2 id="ff-buy-title" className="ff-section-title">
            ¿Puedo permitirme esta compra?
          </h2>
          {(savedId || result) && (
            <Button size="small" icon={<PlusOutlined />} onClick={startNew}>
              Otra compra
            </Button>
          )}
        </div>
        <p className="ff-hint">
          Escribe lo que quieres comprar y cómo lo pagarías. FerFinance lo cruza con tu plata proyectada y compara seis caminos. Es una simulación: no anota nada ni
          mueve tus cuentas.
        </p>

        {saved === null ? (
          <Skeleton active title={false} paragraph={{ rows: 1 }} />
        ) : saved.length > 0 ? (
          <div className="ff-buy__saved" role="list" aria-label="Compras guardadas">
            {saved.map((p) => (
              <span key={p.id} role="listitem" className={`ff-buy__savedItem${savedId === p.id ? " is-open" : ""}`}>
                <button type="button" className="ff-buy__open" onClick={() => void open(p)} disabled={busy !== null} aria-pressed={savedId === p.id}>
                  {p.name}
                </button>
                <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Borrar ${p.name}`} onClick={() => remove(p)} />
              </span>
            ))}
          </div>
        ) : null}

        <form className="ff-buy__form" onSubmit={(e) => void calc(e)} noValidate>
          <div className="ff-buy__grid">
            <label className="ff-plan__field ff-buy__wide" htmlFor="ff-buy-name">
              <span>Qué quieres comprar</span>
              <Input id="ff-buy-name" maxLength={80} value={form.name} placeholder="Una moto, un computador…" onChange={(e) => set("name", e.target.value)} />
            </label>
            <label className="ff-plan__field" htmlFor="ff-buy-price">
              <span>Precio</span>
              <MoneyInput id="ff-buy-price" value={form.price ?? undefined} onChange={(v) => set("price", typeof v === "number" ? v : null)} />
            </label>
            <label className="ff-plan__field" htmlFor="ff-buy-down">
              <span>Cuota inicial</span>
              <MoneyInput id="ff-buy-down" allowZero value={form.downPayment ?? undefined} onChange={(v) => set("downPayment", typeof v === "number" ? v : 0)} />
            </label>
          </div>

          {financed > 0 && (
            <fieldset className="ff-buy__credit">
              <legend>
                Lo que financiarías: <b>{formatMoney(financed)}</b>
              </legend>
              <div className="ff-buy__grid">
                <label className="ff-plan__field" htmlFor="ff-buy-rate">
                  <span>Tasa del crédito (E.A.)</span>
                  <PercentInput
                    id="ff-buy-rate"
                    value={form.eaPercent ?? undefined}
                    onChange={(v) => set("eaPercent", v === null || v === undefined ? null : Number(v))}
                  />
                </label>
                <label className="ff-plan__field" htmlFor="ff-buy-term">
                  <span>Plazo (meses)</span>
                  <InputNumber
                    id="ff-buy-term"
                    min={1}
                    max={120}
                    precision={0}
                    inputMode="numeric"
                    value={form.termMonths ?? undefined}
                    onChange={(v) => set("termMonths", v === null || v === undefined ? null : Number(v))}
                    style={{ width: "100%" }}
                  />
                </label>
              </div>
              <p className="ff-hint">Usa la tasa que te ofrecen (pregúntala o búscala en la cotización): FerFinance no la inventa.</p>
            </fieldset>
          )}

          <details className="ff-buy__more" open={hasCosts || undefined}>
            <summary>Lo que cuesta tenerla y lo que ahorras (opcional)</summary>
            <p className="ff-hint">Lo que dejes en blanco cuenta como cero.</p>
            <div className="ff-buy__grid">
              {COST_FIELDS.map((c) => (
                <label key={c.key} className="ff-plan__field" htmlFor={`ff-buy-${c.key}`}>
                  <span>
                    {c.label} <span className="ff-hint">({c.hint})</span>
                  </span>
                  <MoneyInput
                    id={`ff-buy-${c.key}`}
                    allowZero
                    value={(form[c.key] as number | null) ?? undefined}
                    onChange={(v) => set(c.key, (typeof v === "number" ? v : null) as never)}
                  />
                </label>
              ))}
              <label className="ff-plan__field" htmlFor="ff-buy-alt">
                <span>
                  Cuota inicial más alta <span className="ff-hint">(para comparar; si no, la tuya más el 10 % del precio)</span>
                </span>
                <MoneyInput id="ff-buy-alt" allowZero value={form.altDownPayment ?? undefined} onChange={(v) => set("altDownPayment", typeof v === "number" ? v : null)} />
              </label>
            </div>
          </details>

          <div className="ff-buy__foot">
            <span className="ff-buy__horizon">
              <span>Mirar</span>
              <Segmented
                aria-label="Cuántos meses mirar"
                value={form.horizonMonths}
                onChange={(v) => set("horizonMonths", v as Horizon)}
                options={[
                  { value: 12, label: "1 año" },
                  { value: 24, label: "2 años" },
                  { value: 36, label: "3 años" },
                ]}
              />
            </span>
            <span className="ff-actions">
              <Button type="primary" htmlType="submit" loading={busy === "calc"} disabled={busy !== null && busy !== "calc"}>
                Calcular
              </Button>
              <Button icon={<SaveOutlined />} onClick={() => void save()} loading={busy === "save"} disabled={busy !== null && busy !== "save"}>
                {savedId ? "Guardar cambios" : "Guardar"}
              </Button>
            </span>
          </div>
          {error && (
            <p className="ff-note ff-note--error" role="alert">
              {error}
            </p>
          )}
        </form>
      </section>

      {busy !== null && busy !== "save" && !result && <Skeleton active paragraph={{ rows: 6 }} />}
      {result && <PurchaseResult data={result.data} stale={stale} />}
    </div>
  );
}

const pct = (v: string | null) => (v === null ? "—" : `${String(Math.round(Number(v) * 10) / 10).replace(".", ",")} %`);

function PurchaseResult({ data, stale }: { data: PurchasePreview; stale: boolean }) {
  const { conclusion, costs, load, liquidity } = data;
  const verdict = VERDICT[conclusion.verdict];
  const best = conclusion.best ?? "NOW";
  const [selected, setSelected] = useState<PurchaseVariant>(best === "KEEP" ? "NOW" : best);
  useEffect(() => setSelected(conclusion.best && conclusion.best !== "KEEP" ? conclusion.best : "NOW"), [conclusion.best, data]);
  const option = data.options.find((o) => o.variant === selected) ?? data.options[0];
  const keep = data.options.find((o) => o.variant === "KEEP") ?? null;
  const money = (v: string | null | undefined) => (v === null || v === undefined ? "—" : keepMoneyTogether(formatMoney(v)));
  const liquidityAfter = toAmount(liquidity.after) ?? 0;

  return (
    <section className={`ff-card ff-buy__result${stale ? " is-stale" : ""}`} aria-labelledby="ff-buy-verdict" aria-live="polite">
      <div className={`ff-buy__verdict is-${verdict.tone}`}>
        <span className="ff-buy__badge">{verdict.label}</span>
        <h3 id="ff-buy-verdict">{keepMoneyTogether(conclusion.headline)}</h3>
        {conclusion.lines.length > 0 && (
          <ul>
            {conclusion.lines.map((l) => (
              <li key={l}>{keepMoneyTogether(l)}</li>
            ))}
          </ul>
        )}
      </div>
      {stale && (
        <p className="ff-note ff-note--warning" role="status">
          Cambiaste datos: toca «Calcular» para ver el resultado con lo nuevo.
        </p>
      )}

      {costs && (
        <dl className="ff-buy__tiles">
          {toAmount(costs.installment) ? (
            <div>
              <dt>Cuota del crédito (estimado)</dt>
              <dd>{money(costs.installment)}</dd>
              <span className="ff-hint">
                {costs.termMonths} {costs.termMonths === 1 ? "cuota" : "cuotas"}
                {costs.lastInstallment !== costs.installment ? `; la última de ${money(costs.lastInstallment)}` : ""}
              </span>
            </div>
          ) : null}
          <div>
            <dt>Tenerla cuesta al mes</dt>
            <dd>{money(costs.ownershipMonthly)}</dd>
            <span className="ff-hint">Cuota y costos{toAmount(costs.replacedMonthly) ? `, menos ${money(costs.replacedMonthly)} que dejas de gastar: ${money(costs.netMonthly)}` : ""}</span>
          </div>
          {toAmount(costs.totalInterest) ? (
            <div>
              <dt>Intereses del crédito</dt>
              <dd>{money(costs.totalInterest)}</dd>
              <span className="ff-hint">Pagas {money(costs.totalInstallments)} en cuotas</span>
            </div>
          ) : null}
          <div>
            <dt>Total mientras pagas</dt>
            <dd>{money(costs.totalDuringFinancing)}</dd>
            <span className="ff-hint">Cuota inicial, cuotas y costos de esos meses</span>
          </div>
          <div>
            <dt>Carga financiera ({monthYear(load.month)})</dt>
            <dd>
              {pct(load.before)} → {pct(load.after)}
            </dd>
            <span className="ff-hint">
              Lo que se va en deudas de tus ingresos. Tus rangos: hasta {load.ranges.low} % baja, {load.ranges.moderate} % moderada.
            </span>
          </div>
          <div>
            <dt>Te queda al mes ({monthYear(liquidity.month)})</dt>
            <dd className={liquidityAfter < 0 ? "ff-amount--out" : undefined}>{money(liquidity.after)}</dd>
            <span className="ff-hint">Tus ingresos de cada mes menos lo que pagas y ahorras, sin lo extraordinario. Sin la compra: {money(liquidity.before)}</span>
          </div>
        </dl>
      )}

      <div className="ff-buy__tablewrap" role="region" aria-label="Las seis opciones" tabIndex={0}>
        <table className="ff-mini__table ff-buy__table">
          <caption className="ff-hint">Toca una opción para verla en la gráfica.</caption>
          <thead>
            <tr>
              <th scope="col">Opción</th>
              <th scope="col" className="is-num">
                Cuota
              </th>
              <th scope="col" className="is-num">
                Intereses
              </th>
              <th scope="col" className="is-num">
                Saldo más bajo
              </th>
              <th scope="col" className="is-num">
                Días en rojo
              </th>
              <th scope="col" className="is-num">
                Al final
              </th>
            </tr>
          </thead>
          <tbody>
            {data.options.map((o) => (
              <tr key={o.variant} className={`${o.variant === selected ? "is-selected" : ""}${o.variant === conclusion.best ? " is-best" : ""}`}>
                <th scope="row">
                  <button type="button" className="ff-buy__pick" aria-pressed={o.variant === selected} onClick={() => setSelected(o.variant)}>
                    {o.name}
                  </button>
                  {o.variant === conclusion.best && <span className="ff-chip ff-chip--ok">La mejor</span>}
                  <span className="ff-buy__when">
                    {o.variant === "KEEP" ? "Sin comprar" : o.date ? fullDate(o.date) : ""}
                    {o.variant !== "KEEP" && o.variant !== "CASH" && toAmount(o.downPayment) ? ` · inicial ${money(o.downPayment)}` : ""}
                    {o.outside ? " · cae después de lo que se mira" : ""}
                  </span>
                </th>
                <td className="is-num" data-label="Cuota">
                  {o.costs && toAmount(o.costs.installment) ? money(o.costs.installment) : "—"}
                </td>
                <td className="is-num" data-label="Intereses">
                  {o.costs && toAmount(o.costs.totalInterest) ? money(o.costs.totalInterest) : "—"}
                </td>
                <td className={`is-num${Number(o.lowest.balance) < 0 ? " ff-amount--out" : ""}`} data-label="Saldo más bajo">
                  <span>
                    {money(o.lowest.balance)}
                    <span className="ff-buy__when">{fullDate(o.lowest.date)}</span>
                  </span>
                </td>
                <td className={`is-num${o.redDays > 0 ? " ff-amount--out" : ""}`} data-label="Días en rojo">
                  {o.redDays}
                </td>
                <td className="is-num" data-label="Al final">
                  {money(o.closing)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {option && keep && option.variant !== "KEEP" && <PurchaseChart option={option} keep={keep} />}

      {data.capacity.steps.length > 0 && (
        <details className="ff-assumptions">
          <summary>Tu capacidad de endeudamiento: {money(data.capacity.margin)} al mes</summary>
          <ul>
            {data.capacity.steps.map((s) => (
              <li key={s}>{keepMoneyTogether(s)}</li>
            ))}
          </ul>
        </details>
      )}

      {data.notes.length > 0 && (
        <div className="ff-note ff-note--info">
          {data.notes.map((n) => (
            <p key={n}>{keepMoneyTogether(n)}</p>
          ))}
        </div>
      )}
      <div className="ff-buy__assumptions">
        <b>Supuestos (todo esto es estimado)</b>
        <ul>
          {data.assumptions.map((a) => (
            <li key={a}>{keepMoneyTogether(a)}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** El saldo al cierre de cada mes con la opción escogida frente a no comprar. */
function PurchaseChart({ option, keep }: { option: PurchaseOption; keep: PurchaseOption }) {
  const byKey = new Map(keep.months.map((m) => [m.key, m]));
  const points = option.months.map((m) => ({ key: m.key, mine: Number(m.closing), base: byKey.has(m.key) ? Number(byKey.get(m.key)!.closing) : null, red: m.redDays }));
  const legend: LegendItem[] = [
    { label: option.name, className: "is-term", shape: "line" },
    { label: "Sin comprar", className: "is-base", shape: "line" },
  ];
  const negative = points.some((p) => p.mine < 0 || (p.base ?? 0) < 0);
  return (
    <ChartFrame
      title="Tu saldo al final de cada mes"
      legend={legend}
      ariaLabel={`Tu saldo al final de cada mes con «${option.name}» frente a no comprar.`}
      table={
        <table className="ff-mini__table">
          <thead>
            <tr>
              <th scope="col">Mes</th>
              <th scope="col" className="is-num">
                {option.name}
              </th>
              <th scope="col" className="is-num">
                Sin comprar
              </th>
              <th scope="col" className="is-num">
                Días en rojo
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.key}>
                <td className="ff-nowrap">{monthYear(p.key)}</td>
                <td className="is-num">{formatMoney(p.mine)}</td>
                <td className="is-num">{p.base === null ? "—" : formatMoney(p.base)}</td>
                <td className="is-num">{p.red}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      <LineChart data={points} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--ff-line)" strokeDasharray="0" />
        <XAxis dataKey="key" tickFormatter={(v: string) => monthYear(v)} tick={AXIS_TICK} axisLine={{ stroke: "var(--ff-line)" }} tickLine={false} minTickGap={24} />
        <YAxis tickFormatter={(v: number) => formatMoneyShort(v)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={78} />
        {negative && <ReferenceLine y={0} stroke="var(--ff-cobre)" strokeDasharray="4 3" label={{ value: "$ 0", position: "insideTopLeft", fill: "var(--ff-cobre)", fontSize: 11 }} />}
        <Tooltip
          cursor={{ stroke: "var(--ff-muted)", strokeWidth: 1 }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0].payload as (typeof points)[number];
            return (
              <Tip
                title={monthYear(p.key)}
                rows={[
                  { ...legend[0], value: formatMoney(p.mine) },
                  ...(p.base === null ? [] : [{ ...legend[1], value: formatMoney(p.base) }]),
                ]}
                total={p.red > 0 ? `${p.red} ${p.red === 1 ? "día" : "días"} en rojo` : undefined}
              />
            );
          }}
        />
        <Line type="linear" dataKey="base" stroke="var(--ff-chart-base)" strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} isAnimationActive={false} />
        <Line type="linear" dataKey="mine" stroke="var(--ff-chart-term)" strokeWidth={2} dot={false} activeDot={ACTIVE_DOT} isAnimationActive={false} />
      </LineChart>
    </ChartFrame>
  );
}
