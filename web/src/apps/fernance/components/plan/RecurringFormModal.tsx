import { App, Checkbox, DatePicker, Input, InputNumber, Modal, Segmented, Select } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { createRecurring, updateRecurring } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { autoExtraRecurring } from "../../income";
import { currencyHasCents } from "../../money";
import { MAX_DAYS } from "../../responsibilities";
import { RECURRENCE_LABELS, RECURRING_TYPE_LABELS, type Recurrence, type Recurring, type RecurringPayload, type RecurringType, type WeekendShift } from "../../types";
import { AccountChips } from "../AccountChips";
import { CategoryChips } from "../CategoryPicker";
import { Field } from "../credit/Field";
import { MoneyInput } from "../MoneyInput";
import { EveryDaysFields } from "./EveryDaysFields";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

type Draft = {
  type: RecurringType;
  name: string;
  amount: number | null;
  estimated: boolean;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  frequency: Recurrence;
  /** Cada cuántos días, meses o años. */
  intervalCount: number | null;
  dayOfMonth: number | null;
  secondDay: number | null;
  month: number | null;
  startDate: string;
  endDate: string | null;
  weekendShift: WeekendShift;
  note: string;
  family: boolean;
  /** null = como diga la regla automática (hasta que la persona toque la casilla). */
  extraordinary: boolean | null;
};

function initial(r: Recurring | null, defaults: { type?: RecurringType; accountId?: string | null }): Draft {
  if (r)
    return {
      type: r.type,
      name: r.name,
      amount: r.amount,
      estimated: r.estimated,
      accountId: r.accountId,
      toAccountId: r.toAccountId,
      categoryId: r.categoryId,
      frequency: r.frequency,
      intervalCount: r.intervalCount,
      dayOfMonth: r.dayOfMonth,
      secondDay: r.secondDay,
      month: r.month,
      startDate: r.startDate,
      endDate: r.endDate,
      weekendShift: r.weekendShift,
      note: r.note ?? "",
      family: r.family,
      extraordinary: r.extraordinaryChoice,
    };
  const today = todayKey();
  return {
    type: defaults.type ?? "EXPENSE",
    name: "",
    amount: null,
    estimated: false,
    accountId: defaults.accountId ?? null,
    toAccountId: null,
    categoryId: null,
    frequency: "MONTHLY",
    intervalCount: 1,
    dayOfMonth: Number(today.slice(8, 10)),
    secondDay: null,
    month: null,
    startDate: today,
    endDate: null,
    weekendShift: "NONE",
    note: "",
    family: false,
    extraordinary: null,
  };
}

/** Lo que falta para guardar, o null. */
function problem(d: Draft): string | null {
  if (!d.name.trim()) return "Ponle un nombre.";
  if (!d.amount || d.amount < 1) return "Escribe el valor.";
  if (!d.accountId) return "Elige la cuenta.";
  if (d.type === "TRANSFER" && (!d.toAccountId || d.toAccountId === d.accountId)) return "Elige a qué cuenta va.";
  if (d.frequency === "SEMIMONTHLY" && (!d.dayOfMonth || !d.secondDay || d.secondDay <= d.dayOfMonth))
    return "En la quincena, el segundo día va después del primero (por ejemplo, 15 y 30).";
  if (d.frequency === "DAYS" && (!d.intervalCount || d.intervalCount < 1 || d.intervalCount > MAX_DAYS)) return `Escribe cada cuántos días (de 1 a ${MAX_DAYS}).`;
  if (d.endDate && d.endDate < d.startDate) return "La fecha final va después del inicio.";
  return null;
}

type Props = {
  open: boolean;
  recurring?: Recurring | null;
  defaults?: { type?: RecurringType; accountId?: string | null };
  onClose: () => void;
  onDone: (r: Recurring) => void;
};

/**
 * Un ingreso o un gasto que se repite (la quincena, el arriendo, la prima) o una transferencia fija (el ahorro, el pago
 * de la tarjeta). No mueve plata: cada vez que toca, lo confirmas y ahí sí se anota.
 */
export function RecurringFormModal({ open, recurring = null, defaults = {}, onClose, onDone }: Props) {
  const { message } = App.useApp();
  const { accounts, categories } = useFinanceContext();
  const [d, setD] = useState<Draft>(() => initial(recurring, defaults));
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (open) {
      setD(initial(recurring, defaults));
      setTried(false);
    }
    // Solo al abrir (los valores por defecto cambian de identidad en cada render).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recurring]);

  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const currency = accounts.find((a) => a.id === d.accountId)?.currency ?? "COP";
  const cents = currencyHasCents(currency);
  const err = problem(d);

  const save = async () => {
    setTried(true);
    if (err || !d.accountId || !d.amount) return;
    setSaving(true);
    const payload: RecurringPayload = {
      // El tipo no se cambia después (un ingreso que pasa a gasto es otro fijo): la API no lo acepta al editar.
      ...(recurring ? {} : { type: d.type }),
      name: d.name.trim(),
      amount: d.amount,
      estimated: d.estimated,
      accountId: d.accountId,
      toAccountId: d.type === "TRANSFER" ? d.toAccountId : null,
      categoryId: d.type === "TRANSFER" ? null : d.categoryId,
      frequency: d.frequency,
      intervalCount: d.intervalCount ?? 1,
      dayOfMonth: d.frequency === "MONTHLY" || d.frequency === "SEMIMONTHLY" || d.frequency === "YEARLY" ? d.dayOfMonth : null,
      secondDay: d.frequency === "SEMIMONTHLY" ? d.secondDay : null,
      month: d.frequency === "YEARLY" ? d.month : null,
      startDate: d.startDate,
      endDate: d.frequency === "ONCE" ? null : d.endDate,
      weekendShift: d.weekendShift,
      note: d.note.trim(),
      // Un ingreso no es una responsabilidad familiar.
      family: d.type === "INCOME" ? false : d.family,
      extraordinary: d.type === "INCOME" ? d.extraordinary : null,
    };
    try {
      const r = recurring ? await updateRecurring(recurring.id, payload) : await createRecurring(payload);
      message.success(recurring ? "Fijo actualizado" : "Fijo guardado: aparece en el calendario");
      onDone(r);
      onClose();
    } catch (e) {
      message.error(apiErrorMessage(e, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  };

  const freq = d.frequency;
  // Lo de una sola vez nunca es un ingreso de cada mes.
  const extra = freq === "ONCE" || (d.extraordinary ?? autoExtraRecurring(freq, categories.find((c) => c.id === d.categoryId)?.systemKey));
  return (
    <Modal
      open={open}
      title={recurring ? "Editar fijo" : "Nuevo fijo"}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      onOk={() => void save()}
      onCancel={onClose}
      destroyOnHidden
      width={560}
    >
      <div className="ff-form-stack">
        <Segmented
          block
          aria-label="Qué es"
          value={d.type}
          disabled={!!recurring}
          onChange={(v) => set({ type: v as RecurringType, categoryId: null })}
          options={(Object.keys(RECURRING_TYPE_LABELS) as RecurringType[]).map((t) => ({ value: t, label: RECURRING_TYPE_LABELS[t] }))}
        />
        <Field id="ff-rec-name" label="Nombre">
          <Input
            id="ff-rec-name"
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder={d.type === "INCOME" ? "Quincena, prima de junio…" : d.type === "TRANSFER" ? "Ahorro, pago de la tarjeta…" : "Arriendo, internet, gimnasio…"}
            maxLength={120}
          />
        </Field>
        <Field id="ff-rec-amount" label={`Valor${cents ? ` (${currency})` : ""}`}>
          <MoneyInput
            id="ff-rec-amount"
            key={cents ? "c" : "p"}
            cents={cents}
            prefix={cents ? currency : "$"}
            value={d.amount ?? undefined}
            onChange={(v) => set({ amount: v === null || v === undefined ? null : Number(v) })}
          />
        </Field>
        <Checkbox checked={d.estimated} onChange={(e) => set({ estimated: e.target.checked })}>
          El valor cambia cada vez (es un estimado: al confirmar escribes el real)
        </Checkbox>
        {d.type === "INCOME" && (
          <Checkbox checked={extra} disabled={freq === "ONCE"} onChange={(e) => set({ extraordinary: e.target.checked })}>
            Es extraordinario (prima, cesantías, un CDT que se vence): no cuenta como ingreso de cada mes en Salud
          </Checkbox>
        )}
        {d.type !== "INCOME" && (
          <Checkbox checked={d.family} onChange={(e) => set({ family: e.target.checked })}>
            Es una responsabilidad familiar (lo que das para tu familia: en Salud y en la proyección va aparte)
          </Checkbox>
        )}
        <div className="ff-field">
          <span className="ff-field__label">{d.type === "INCOME" ? "Entra a" : "Sale de"}</span>
          <AccountChips label="Cuenta" value={d.accountId} onChange={(id) => set({ accountId: id, ...(d.toAccountId === id ? { toAccountId: null } : {}) })} />
        </div>
        {d.type === "TRANSFER" && (
          <div className="ff-field">
            <span className="ff-field__label">Llega a</span>
            <AccountChips label="Cuenta de llegada" value={d.toAccountId} exclude={d.accountId} onChange={(id) => set({ toAccountId: id })} />
          </div>
        )}
        {d.type !== "TRANSFER" && (
          <div className="ff-field">
            <span className="ff-field__label">Categoría (opcional)</span>
            <CategoryChips kind={d.type === "INCOME" ? "INCOME" : "EXPENSE"} value={d.categoryId} onChange={(id) => set({ categoryId: id })} />
          </div>
        )}
        <div className="ff-grid2">
          <Field id="ff-rec-freq" label="Se repite">
            <Select
              id="ff-rec-freq"
              value={freq}
              onChange={(v: Recurrence) => {
                const day = Number(d.startDate.slice(8, 10));
                set({
                  frequency: v,
                  // Lo que ya tenía si vuelve a su frecuencia; «cada 50» no se pasa de días a meses.
                  intervalCount: recurring?.frequency === v ? recurring.intervalCount : v === "DAYS" ? null : 1,
                  ...(v === "SEMIMONTHLY" ? { dayOfMonth: d.dayOfMonth && d.dayOfMonth <= 15 ? d.dayOfMonth : 15, secondDay: 30 } : {}),
                  ...(v === "MONTHLY" ? { dayOfMonth: d.dayOfMonth ?? day } : {}),
                  ...(v === "YEARLY" ? { month: d.month ?? Number(d.startDate.slice(5, 7)), dayOfMonth: d.dayOfMonth ?? day } : {}),
                });
              }}
              options={(Object.keys(RECURRENCE_LABELS) as Recurrence[]).map((k) => ({ value: k, label: RECURRENCE_LABELS[k] }))}
              style={{ width: "100%" }}
            />
          </Field>
          {freq !== "DAYS" && <Field id="ff-rec-start" label={freq === "ONCE" ? "Fecha" : freq === "WEEKLY" || freq === "BIWEEKLY" ? "Desde (ese día de la semana)" : "Desde"}>
            <DatePicker
              id="ff-rec-start"
              value={dayjs(d.startDate)}
              onChange={(x) => x && set({ startDate: x.format("YYYY-MM-DD") })}
              format="D MMM YYYY"
              allowClear={false}
              style={{ width: "100%" }}
            />
          </Field>}
        </div>
        {freq === "DAYS" && (
          <EveryDaysFields
            idPrefix="ff-rec"
            days={d.intervalCount}
            startDate={d.startDate}
            startLabel={recurring ? "Contando desde" : "¿Cuándo toca la próxima?"}
            onDays={(v) => set({ intervalCount: v })}
            onStart={(v) => set({ startDate: v })}
          />
        )}
        {(freq === "MONTHLY" || freq === "SEMIMONTHLY" || freq === "YEARLY") && (
          <div className="ff-grid2">
            {freq === "YEARLY" && (
              <Field id="ff-rec-month" label="Mes">
                <Select
                  id="ff-rec-month"
                  value={d.month ?? undefined}
                  onChange={(v: number) => set({ month: v })}
                  options={MONTHS.map((m, i) => ({ value: i + 1, label: m }))}
                  style={{ width: "100%" }}
                />
              </Field>
            )}
            <Field id="ff-rec-day" label={freq === "SEMIMONTHLY" ? "Primer día" : "Día del mes"} extra={freq !== "SEMIMONTHLY" ? "Si el mes es más corto, cae el último día." : undefined}>
              <InputNumber id="ff-rec-day" min={1} max={31} precision={0} value={d.dayOfMonth ?? undefined} onChange={(v) => set({ dayOfMonth: v ?? null })} style={{ width: "100%" }} />
            </Field>
            {freq === "SEMIMONTHLY" && (
              <Field id="ff-rec-day2" label="Segundo día" extra="El 30 cae el último día en febrero.">
                <InputNumber id="ff-rec-day2" min={2} max={31} precision={0} value={d.secondDay ?? undefined} onChange={(v) => set({ secondDay: v ?? null })} style={{ width: "100%" }} />
              </Field>
            )}
          </div>
        )}
        {freq !== "ONCE" && (
          <Field id="ff-rec-end" label="Hasta (opcional)">
            <DatePicker
              id="ff-rec-end"
              value={d.endDate ? dayjs(d.endDate) : null}
              onChange={(x) => set({ endDate: x ? x.format("YYYY-MM-DD") : null })}
              format="D MMM YYYY"
              style={{ width: "100%" }}
            />
          </Field>
        )}
        <Field id="ff-rec-weekend" label="Si cae en fin de semana">
          <Segmented
            id="ff-rec-weekend"
            block
            value={d.weekendShift}
            onChange={(v) => set({ weekendShift: v as WeekendShift })}
            options={[
              { value: "NONE", label: "Ese día" },
              { value: "BEFORE", label: "El viernes antes" },
              { value: "AFTER", label: "El lunes después" },
            ]}
          />
        </Field>
        <Input value={d.note} onChange={(e) => set({ note: e.target.value })} placeholder="Nota (opcional)" aria-label="Nota" maxLength={300} />
        {tried && err && (
          <p className="ff-field__error" role="alert">
            {err}
          </p>
        )}
      </div>
    </Modal>
  );
}
