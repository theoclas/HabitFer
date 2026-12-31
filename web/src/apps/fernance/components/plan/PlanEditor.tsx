import { CalendarOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Input, InputNumber, Select, Skeleton } from "antd";
import dayjs from "dayjs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { deletePlan, fetchPlans, previewPlan, saveCardPlan, saveCreditPlan } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { currencyHasCents, formatMoneyIn, fullDate, monthYear } from "../../money";
import { firstPayDay } from "../../planning";
import { PLAN_STEP_LABELS, type PlanDebt, type PlanPreview, type PlansOverview, type PlanStepKind, type PlanStepPayload } from "../../types";
import { FfHelp } from "../FfHelp";
import { MoneyInput } from "../MoneyInput";

type Target = { creditId?: string; cardAccountId?: string };

/** Un paso mientras se edita (la deuda de «al terminar» va como su llave: «credit:…» o «card:…»). */
type DraftStep = {
  uid: number;
  kind: PlanStepKind;
  amount: number | null;
  startDate: string | null;
  endDate: string | null;
  repetitions: number | null;
  dayOfMonth: number | null;
  after: string | null;
  label: string;
};

let uidSeq = 1;

function toDraft(d: PlanDebt | null): DraftStep[] {
  return (d?.plan?.steps ?? []).map((s) => ({
    uid: uidSeq++,
    kind: s.kind,
    amount: s.amount,
    startDate: s.startDate,
    endDate: s.endDate,
    repetitions: s.repetitions,
    dayOfMonth: s.dayOfMonth ?? null,
    after: s.afterCreditId ? `credit:${s.afterCreditId}` : s.afterCardAccountId ? `card:${s.afterCardAccountId}` : null,
    label: s.label ?? "",
  }));
}

function toPayload(steps: DraftStep[]): PlanStepPayload[] {
  return steps.map((s) => ({
    kind: s.kind,
    amount: s.kind === "PAYOFF" ? null : s.amount,
    startDate: s.kind === "ROLLOVER" ? null : s.startDate,
    endDate: s.kind === "RECURRING" ? s.endDate : null,
    repetitions: s.kind === "RECURRING" ? s.repetitions : null,
    dayOfMonth: s.kind === "RECURRING" ? s.dayOfMonth : null,
    afterCreditId: s.kind === "ROLLOVER" && s.after?.startsWith("credit:") ? s.after.slice(7) : null,
    afterCardAccountId: s.kind === "ROLLOVER" && s.after?.startsWith("card:") ? s.after.slice(5) : null,
    label: s.label.trim() || null,
  }));
}

/** Lo que falta en cada paso (lo mismo que revisa la API), o null si está completo. `installments`: un crédito con cuotas. */
function stepError(s: DraftStep, installments: boolean): string | null {
  if (installments && s.kind === "RECURRING" && !s.amount) return !s.dayOfMonth ? "Escribe el valor o el día en que pagas la cuota." : !s.startDate ? "Escribe la fecha." : rangeError(s);
  if ((s.kind === "RECURRING" || s.kind === "ONE_TIME") && !(s.amount && s.amount > 0)) return "Escribe el valor.";
  if (s.kind !== "ROLLOVER" && !s.startDate) return "Escribe la fecha.";
  if (rangeError(s)) return rangeError(s);
  if (s.kind === "ROLLOVER" && !s.after) return "Elige la deuda que termina primero.";
  return null;
}

const rangeError = (s: DraftStep) => (s.kind === "RECURRING" && s.endDate && s.startDate && s.endDate < s.startDate ? "La fecha final va después del inicio." : null);

const monthsApart = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/**
 * El plan de pago de un crédito o una tarjeta: cuánto piensas pagar y cuándo (cada mes, un abono, pagar todo, o lo de
 * otra deuda al terminarla). Es solo una proyección: no mueve plata ni cambia las cuotas del banco. Antes de guardar
 * muestra qué cambia: la fecha en que terminas y los intereses.
 */
export function PlanEditor({ creditId, cardAccountId, onChanged }: Target & { onChanged?: () => void }) {
  const { message, modal } = App.useApp();
  const { accounts, bumpData } = useFinanceContext();
  const key = creditId ? `credit:${creditId}` : `card:${cardAccountId}`;
  const [overview, setOverview] = useState<PlansOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<DraftStep[]>([]);
  const [fromAccountId, setFromAccountId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const reqSeq = useRef(0);

  const debt = overview?.debts.find((d) => d.key === key) ?? null;
  const currency = debt?.currency ?? "COP";
  const cents = currencyHasCents(currency);
  const fm = useCallback((v: string | number | null | undefined) => formatMoneyIn(v ?? 0, currency), [currency]);

  const reset = useCallback((o: PlansOverview) => {
    const d = o.debts.find((x) => x.key === key) ?? null;
    setOverview(o);
    setSteps(toDraft(d));
    setFromAccountId(d?.plan?.fromAccountId ?? d?.fromAccountId ?? null);
    setDirty(false);
    setPreview(null);
    setPreviewError(null);
  }, [key]);

  const load = useCallback(async () => {
    try {
      setError(null);
      reset(await fetchPlans());
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudo cargar el plan."));
    }
  }, [reset]);

  useEffect(() => {
    void load();
  }, [load]);

  // Un crédito con cuotas: puede escoger solo el día en que las paga.
  const installments = debt?.kind === "credit" && !debt.open;
  const invalid = steps.map((s) => stepError(s, installments));
  const valid = invalid.every((e) => !e);

  // La vista previa, un momento después de cada cambio.
  useEffect(() => {
    if (!dirty || !valid || !debt) return;
    const seq = ++reqSeq.current;
    const timer = setTimeout(() => {
      previewPlan({ ...(creditId ? { creditId } : { cardAccountId }), steps: toPayload(steps), fromAccountId })
        .then((p) => {
          if (seq !== reqSeq.current) return;
          setPreview(p);
          setPreviewError(null);
        })
        .catch((err: unknown) => {
          if (seq !== reqSeq.current) return;
          setPreview(null);
          setPreviewError(apiErrorMessage(err, "No se pudo calcular el plan."));
        });
    }, 450);
    return () => clearTimeout(timer);
  }, [dirty, valid, steps, fromAccountId, creditId, cardAccountId, debt]);

  const others = useMemo(() => (overview?.debts ?? []).filter((d) => d.key !== key), [overview, key]);
  // En un crédito (o con un pago mensual anotado) un abono va aparte de lo de ese mes; en una tarjeta sin pago anotado
  // lo que dice el plan es el pago del mes.
  const extraOnTop = !debt || debt.kind === "credit" || (debt.plannedPayment ?? null) !== null;
  const kindLabel = (k: PlanStepKind) => (k === "ONE_TIME" && !extraOnTop ? "Un pago" : PLAN_STEP_LABELS[k]);
  const stepHint = (k: PlanStepKind) =>
    k === "RECURRING"
      ? debt?.open
        ? "Lo que abonas en total cada mes desde esa fecha."
        : "Lo que pagas en total cada mes desde esa fecha. Si es menos de lo que pide el banco, se cuenta lo del banco."
      : k === "ONE_TIME"
        ? extraOnTop
          ? "Plata aparte de lo de ese mes: se suma a la cuota (o a tu pago de cada mes)."
          : "Lo que pagas ese mes. Si es menos que el mínimo, se cuenta el mínimo."
        : k === "PAYOFF"
          ? "Pagas todo lo que falte en esa fecha."
          : "Cuando termine esa deuda, lo que pagabas allá se suma aquí cada mes.";
  const cashAccounts = accounts.filter((a) => a.kind !== "CREDIT_CARD" && a.kind !== "INVESTMENT");

  const change = (uid: number, patch: Partial<DraftStep>) => {
    setSteps((list) => list.map((s) => (s.uid === uid ? { ...s, ...patch } : s)));
    setDirty(true);
  };
  const add = (kind: PlanStepKind, patch: Partial<DraftStep> = {}) => {
    const firstDue = debt?.projection.rows[0]?.date ?? dayjs().add(1, "month").format("YYYY-MM-DD");
    setSteps((list) => [
      ...list,
      {
        uid: uidSeq++,
        kind,
        amount: null,
        startDate: kind === "ROLLOVER" ? null : firstDue,
        endDate: null,
        repetitions: null,
        dayOfMonth: null,
        after: kind === "ROLLOVER" ? (others[0]?.key ?? null) : null,
        label: "",
        ...patch,
      },
    ]);
    setDirty(true);
  };
  const removeStep = (uid: number) => {
    setSteps((list) => list.filter((s) => s.uid !== uid));
    setDirty(true);
  };

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    try {
      const body = { steps: toPayload(steps), fromAccountId };
      const o = creditId ? await saveCreditPlan(creditId, body) : await saveCardPlan(cardAccountId as string, body);
      reset(o);
      message.success(steps.length ? "Plan guardado" : debt?.open ? "Plan guardado sin pasos" : "Plan guardado sin pasos: se proyecta con la cuota");
      bumpData();
      onChanged?.();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar el plan"));
    } finally {
      setSaving(false);
    }
  };

  const remove = () => {
    if (!debt?.plan) return;
    const planId = debt.plan.id;
    modal.confirm({
      title: "¿Quitar el plan?",
      content: "La deuda se proyecta otra vez con su cuota (o con el pago que tienes anotado). No se mueve plata.",
      okText: "Quitar",
      okType: "danger",
      cancelText: "Cancelar",
      onOk: async () => {
        try {
          reset(await deletePlan(planId));
          message.success("Plan quitado");
          bumpData();
          onChanged?.();
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo quitar el plan"));
        }
      },
    });
  };

  if (error)
    return (
      <section className="ff-card">
        <p className="ff-note ff-note--error">{error}</p>
        <Button onClick={() => void load()}>Reintentar</Button>
      </section>
    );
  if (!overview) return <Skeleton active paragraph={{ rows: 4 }} />;
  if (!debt)
    return (
      <section className="ff-card" aria-label="Plan de pago">
        <h2 className="ff-section-title">Plan de pago</h2>
        <p className="ff-hint">Esta deuda no tiene saldo que proyectar todavía.</p>
        {overview.notes.map((n) => (
          <p key={n} className="ff-note ff-note--info">
            {n}
          </p>
        ))}
      </section>
    );

  const shown = preview?.after.projection ?? debt.projection;
  const rows = showAll ? shown.rows : shown.rows.slice(0, 12);
  const diff = preview?.difference ?? null;
  const months = diff?.payoffBefore && diff.payoffAfter ? monthsApart(diff.payoffAfter, diff.payoffBefore) : 0;

  return (
    <section className="ff-card ff-plan" aria-labelledby={`ff-plan-${key}`}>
      <div className="ff-card__head">
        <h2 id={`ff-plan-${key}`} className="ff-section-title">
          Plan de pago
        </h2>
        {debt.plan ? <span className="ff-chip ff-chip--gold">Con plan</span> : <span className="ff-chip">{debt.open ? "Opcional" : debt.kind === "card" ? "Sin plan: va con tu pago" : "Sin plan: va con la cuota"}</span>}
      </div>
      <p className="ff-hint">
        Cuánto piensas pagar y cuándo. Es solo una proyección <FfHelp term="proyectado" />: no mueve plata
        {debt.open
          ? ". Esta deuda no tiene fecha fija: si un mes no abonas, nada queda vencido."
          : " ni cambia lo que te cobra el banco. Si un mes pagas menos de lo planeado, nada queda vencido mientras cubras lo mínimo."}
      </p>

      {steps.length === 0 && (
        <p className="ff-note">
          {debt.kind === "card"
            ? "Sin pasos, la tarjeta se proyecta con el pago que anotaste en sus datos (si no anotaste uno, con lo mínimo que toca pagar cada mes)."
            : debt.open
              ? "Sin pasos, se proyecta con el pago sugerido. Si no tiene, no te digo una fecha de fin."
              : "Sin pasos, el crédito se proyecta con sus cuotas."}
        </p>
      )}

      <ol className="ff-plan__steps">
        {steps.map((s, i) => {
          const err = invalid[i];
          return (
            <li key={s.uid} className={`ff-plan__step${err ? " has-error" : ""}`}>
              <div className="ff-plan__stephead">
                <span className="ff-plan__n">{i + 1}</span>
                <Select
                  aria-label={`Paso ${i + 1}: tipo`}
                  value={s.kind}
                  onChange={(k: PlanStepKind) => change(s.uid, { kind: k, ...(k === "ROLLOVER" ? { after: s.after ?? others[0]?.key ?? null } : {}) })}
                  options={(Object.keys(PLAN_STEP_LABELS) as PlanStepKind[]).map((k) => ({ value: k, label: kindLabel(k), disabled: k === "ROLLOVER" && !others.length }))}
                  style={{ minWidth: 190 }}
                />
                <Button type="text" danger icon={<DeleteOutlined />} aria-label={`Quitar el paso ${i + 1}`} onClick={() => removeStep(s.uid)} />
              </div>
              <div className="ff-plan__fields">
                {s.kind === "ROLLOVER" && (
                  <label className="ff-plan__field ff-plan__field--wide">
                    <span>
                      Cuando termine <FfHelp term="alTerminar" />
                    </span>
                    <Select
                      value={s.after ?? undefined}
                      onChange={(v: string) => change(s.uid, { after: v })}
                      options={others.map((o) => ({ value: o.key, label: `${o.kind === "card" ? "💳 " : ""}${o.name}` }))}
                      placeholder="La deuda que termina primero"
                    />
                  </label>
                )}
                {s.kind !== "PAYOFF" && (
                  <label className="ff-plan__field">
                    <span>{s.kind === "ROLLOVER" ? "Sumar cada mes (opcional)" : s.kind === "RECURRING" && installments && s.dayOfMonth ? "Cada mes (opcional)" : s.kind === "ONE_TIME" ? (extraOnTop ? "Abono" : "Pago") : "Cada mes"}</span>
                    <MoneyInput
                      cents={cents}
                      prefix={cents ? currency : "$"}
                      value={s.amount ?? undefined}
                      onChange={(v) => change(s.uid, { amount: v === null || v === undefined ? null : Number(v) })}
                      placeholder={s.kind === "ROLLOVER" ? "Lo que pagabas allá" : s.kind === "RECURRING" && installments && s.dayOfMonth ? "Tu cuota" : "Valor"}
                    />
                  </label>
                )}
                {s.kind !== "ROLLOVER" && (
                  <label className="ff-plan__field">
                    <span>{s.kind === "RECURRING" ? "Desde" : "Fecha"}</span>
                    <DatePicker
                      value={s.startDate ? dayjs(s.startDate) : null}
                      onChange={(d) => change(s.uid, { startDate: d ? d.format("YYYY-MM-DD") : null })}
                      format="D MMM YYYY"
                      allowClear={false}
                      style={{ width: "100%" }}
                    />
                  </label>
                )}
                {s.kind === "RECURRING" && (
                  <>
                    <label className="ff-plan__field">
                      <span>Hasta (opcional)</span>
                      <DatePicker
                        value={s.endDate ? dayjs(s.endDate) : null}
                        onChange={(d) => change(s.uid, { endDate: d ? d.format("YYYY-MM-DD") : null })}
                        format="D MMM YYYY"
                        style={{ width: "100%" }}
                      />
                    </label>
                    <label className="ff-plan__field">
                      <span>O cuántas veces</span>
                      <InputNumber
                        min={1}
                        max={600}
                        precision={0}
                        value={s.repetitions ?? undefined}
                        onChange={(v) => change(s.uid, { repetitions: v ?? null })}
                        placeholder="Hasta terminar"
                        style={{ width: "100%" }}
                      />
                    </label>
                    {!debt.open && (
                      <label className="ff-plan__field">
                        <span>Día en que la pagas (opcional)</span>
                        <InputNumber
                          min={1}
                          max={31}
                          precision={0}
                          value={s.dayOfMonth ?? undefined}
                          onChange={(v) => change(s.uid, { dayOfMonth: v ?? null })}
                          placeholder="La fecha límite"
                          style={{ width: "100%" }}
                        />
                      </label>
                    )}
                  </>
                )}
                {(s.kind === "ONE_TIME" || s.kind === "PAYOFF") && (
                  <label className="ff-plan__field">
                    <span>Nota (opcional)</span>
                    <Input value={s.label} onChange={(e) => change(s.uid, { label: e.target.value })} placeholder="Con la prima de junio" maxLength={80} />
                  </label>
                )}
              </div>
              <p className="ff-hint">
                {s.kind === "RECURRING" && installments && s.dayOfMonth && !s.amount
                  ? "Pagas la cuota de siempre, pero ese día. Los intereses se cuentan igual, hasta la fecha de la cuota."
                  : stepHint(s.kind)}
                {s.kind === "RECURRING" && s.dayOfMonth && s.startDate ? ` En el calendario sale ese día; el primero, el ${fullDate(firstPayDay(s.startDate, s.dayOfMonth))}.` : ""}
              </p>
              {err && (
                <p className="ff-field__error" role="alert">
                  {err}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      <div className="ff-actions">
        {installments && !steps.some((s) => s.kind === "RECURRING" && s.dayOfMonth) && (
          <Button icon={<CalendarOutlined />} onClick={() => add("RECURRING", { startDate: todayKey(), dayOfMonth: 1 })}>
            Escoger el día de pago
          </Button>
        )}
        <Button icon={<PlusOutlined />} onClick={() => add("RECURRING")}>
          Cada mes
        </Button>
        <Button icon={<PlusOutlined />} onClick={() => add("ONE_TIME")}>
          {kindLabel("ONE_TIME")}
        </Button>
        <Button icon={<PlusOutlined />} onClick={() => add("PAYOFF")}>
          Pagar todo
        </Button>
        <Button icon={<PlusOutlined />} onClick={() => add("ROLLOVER")} disabled={!others.length}>
          Al terminar otra deuda
        </Button>
      </div>

      <label className="ff-plan__field ff-plan__field--wide">
        <span>Se paga desde (para el calendario)</span>
        <Select
          allowClear
          value={fromAccountId ?? undefined}
          onChange={(v: string | undefined) => {
            setFromAccountId(v ?? null);
            setDirty(true);
          }}
          options={cashAccounts.map((a) => ({ value: a.id, label: a.name }))}
          placeholder={debt.kind === "card" ? "La cuenta con que pagas la tarjeta" : "La cuenta del crédito"}
        />
      </label>

      <dl className="ff-sums ff-sums--row" aria-live="polite">
        <div className="ff-sums__total">
          <dt>Terminas</dt>
          <dd>{shown.payoffDate ? fullDate(shown.payoffDate) : debt.open ? "Sin fecha: abonas cuando puedas" : "Más de 50 años"}</dd>
        </div>
        {!debt.open && (
          <div>
            <dt>Intereses que faltan</dt>
            <dd>{fm(shown.totalInterest)}</dd>
          </div>
        )}
        <div>
          <dt>Pagas en total</dt>
          <dd>{fm(shown.totalPaid)}</dd>
        </div>
        {shown.freed && (
          <div>
            <dt>Libera al terminar</dt>
            <dd>{fm(shown.freed.monthly)} al mes</dd>
          </div>
        )}
      </dl>

      {dirty && !valid && <p className="ff-hint">Completa los pasos para ver qué cambia.</p>}
      {previewError && <p className="ff-note ff-note--error">{previewError}</p>}
      {diff && (
        <div className="ff-note ff-note--info" role="status">
          {months > 0
            ? `Con estos cambios terminas ${months === 1 ? "1 mes" : `${months} meses`} antes`
            : months < 0
              ? `Con estos cambios terminas ${-months === 1 ? "1 mes" : `${-months} meses`} después`
              : "Con estos cambios terminas el mismo mes"}
          {diff.interest < 0
            ? ` y pagas ${fm(-diff.interest)} menos de intereses.`
            : diff.interest > 0
              ? ` y pagas ${fm(diff.interest)} más de intereses.`
              : ", con los mismos intereses."}
          {preview && preview.debtFreeBefore !== preview.debtFreeAfter && preview.debtFreeAfter && (
            <> Sin deudas el {fullDate(preview.debtFreeAfter)}.</>
          )}
          {preview && preview.others.length > 0 && (
            <ul className="ff-plan__others">
              {preview.others.map((o) => (
                <li key={o.key}>
                  {o.name}: {o.payoffAfter ? monthYear(o.payoffAfter) : "no termina"} (antes {o.payoffBefore ? monthYear(o.payoffBefore) : "no terminaba"})
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {[...shown.messages.map((m) => m.text), ...shown.assumptions].map((t) => (
        <p key={t} className="ff-note">
          {t}
        </p>
      ))}

      {shown.rows.length > 0 && (
        <div className="ff-mini">
          <table className="ff-mini__table">
            <caption className="ff-sr">Así va la deuda mes a mes</caption>
            <thead>
              <tr>
                <th>Fecha</th>
                <th className="is-num">Pago</th>
                <th className="is-num">Intereses</th>
                <th className="is-num">Queda</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date}>
                  <td>
                    {fullDate(r.date)}
                    {r.cash && r.cash.length > 0 && <span className="ff-plan__rownote"> · sale el {r.cash.map((c) => fullDate(c.date)).join(" y el ")}</span>}
                    {r.notes.length > 0 && <span className="ff-plan__rownote"> · {r.notes.join(" · ")}</span>}
                  </td>
                  <td className="is-num">{fm(r.payment)}</td>
                  <td className="is-num">{fm(r.interest)}</td>
                  <td className="is-num">{fm(r.closing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.rows.length > 12 && (
            <Button type="link" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Ver menos" : `Ver los ${shown.rows.length} meses`}
            </Button>
          )}
        </div>
      )}

      <div className="ff-actions">
        <Button type="primary" onClick={() => void save()} loading={saving} disabled={!dirty || !valid}>
          Guardar plan
        </Button>
        {dirty && (
          <Button
            onClick={() => {
              if (overview) reset(overview);
            }}
          >
            Descartar cambios
          </Button>
        )}
        {debt.plan && (
          <Button danger onClick={remove}>
            Quitar el plan
          </Button>
        )}
      </div>
    </section>
  );
}
