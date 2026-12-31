import { ArrowLeftOutlined } from "@ant-design/icons";
import { App, Button, Checkbox, Collapse, DatePicker, Input, InputNumber, Modal, Select } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { createRecurring, updateRecurring } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { currencyHasCents, formatMoneyIn, fullDate } from "../../money";
import { dayPassed, fareNote, fareTotal, firstMonthly, firstYearly, MAX_DAYS, monthName } from "../../responsibilities";
import type { Recurrence, Recurring, RecurringPayload, ResponsibilityPreset, WeekendShift } from "../../types";
import { AccountChips } from "../AccountChips";
import { CategoryChips } from "../CategoryPicker";
import { Field } from "../credit/Field";
import { MoneyInput } from "../MoneyInput";
import { EveryDaysFields } from "../plan/EveryDaysFields";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** El ícono de cada grupo (los mismos de la pantalla). */
export const GROUP_ICONS: Record<string, string> = {
  vivienda: "🏠",
  servicios: "💡",
  suscripciones: "📺",
  transporte: "🚌",
  educacion: "🎓",
  salud: "🩺",
  mascotas: "🐾",
  otras: "📌",
};

/** Lo de siempre (cada mes, quincena, semana, año o cierto número de días) y, si se edita algo hecho en Planear, lo que ya tenía. */
const BASIC_FREQ: Recurrence[] = ["MONTHLY", "SEMIMONTHLY", "WEEKLY", "YEARLY", "DAYS"];
const WEEKEND: { value: WeekendShift; label: string }[] = [
  { value: "NONE", label: "Ese día" },
  { value: "BEFORE", label: "El viernes antes" },
  { value: "AFTER", label: "El lunes después" },
];
const FREQ_LABEL: Record<Recurrence, string> = {
  MONTHLY: "Cada mes",
  SEMIMONTHLY: "Cada quincena",
  WEEKLY: "Cada semana",
  YEARLY: "Cada año",
  BIWEEKLY: "Cada 14 días",
  ONCE: "Una vez",
  DAYS: "Cada cierto número de días",
};

type Draft = {
  preset: string | null;
  name: string;
  amount: number | null;
  estimated: boolean;
  accountId: string | null;
  categoryId: string | null;
  frequency: Recurrence;
  /** Cada cuántos días, meses o años. */
  intervalCount: number | null;
  dayOfMonth: number | null;
  secondDay: number | null;
  month: number | null;
  startDate: string;
  /** Una nueva: contar también la de este mes aunque su día ya pasó. */
  includeThisMonth: boolean;
  endDate: string | null;
  weekendShift: WeekendShift;
  note: string;
  family: boolean;
  fare: number | null;
  trips: number | null;
  days: number | null;
};

function initial(r: Recurring | null, accountId: string | null): Draft {
  const today = todayKey();
  if (r)
    return {
      preset: null,
      name: r.name,
      amount: r.amount,
      estimated: r.estimated,
      accountId: r.accountId,
      categoryId: r.categoryId,
      frequency: r.frequency,
      intervalCount: r.intervalCount,
      dayOfMonth: r.dayOfMonth ?? Number(r.startDate.slice(8, 10)),
      secondDay: r.secondDay,
      month: r.month ?? (r.frequency === "YEARLY" ? Number(r.startDate.slice(5, 7)) : null),
      startDate: r.startDate,
      includeThisMonth: false,
      endDate: r.endDate,
      weekendShift: r.weekendShift,
      note: r.note ?? "",
      family: r.family,
      fare: null,
      trips: 2,
      days: 22,
    };
  return {
    preset: null,
    name: "",
    amount: null,
    estimated: false,
    accountId,
    categoryId: null,
    frequency: "MONTHLY",
    intervalCount: 1,
    dayOfMonth: Number(today.slice(8, 10)),
    secondDay: null,
    month: null,
    startDate: today,
    includeThisMonth: false,
    endDate: null,
    weekendShift: "NONE",
    note: "",
    family: false,
    fare: null,
    trips: 2,
    days: 22,
  };
}

/** Lo que falta para guardar, o null. */
function problem(d: Draft): string | null {
  if (!d.name.trim()) return "Escribe qué es (por ejemplo, «Arriendo»).";
  if (!d.amount || d.amount <= 0) return "Escribe el valor.";
  if (!d.accountId) return "Elige de qué cuenta sale.";
  if ((d.frequency === "MONTHLY" || d.frequency === "YEARLY") && !d.dayOfMonth) return "Escribe el día en que lo pagas.";
  if (d.frequency === "SEMIMONTHLY" && (!d.dayOfMonth || !d.secondDay || d.secondDay <= d.dayOfMonth))
    return "En la quincena, el segundo día va después del primero (por ejemplo, 15 y 30).";
  if (d.frequency === "YEARLY" && !d.month) return "Elige el mes en que lo pagas.";
  if (d.frequency === "DAYS" && (!d.intervalCount || d.intervalCount < 1 || d.intervalCount > MAX_DAYS)) return `Escribe cada cuántos días (de 1 a ${MAX_DAYS}).`;
  if (d.endDate && d.endDate < d.startDate) return "La fecha final va después del inicio.";
  return null;
}

type Props = {
  open: boolean;
  /** Para editar; sin esto es una nueva. */
  item?: Recurring | null;
  presets: ResponsibilityPreset[];
  /** Empezar con una sugerencia elegida (desde la pantalla vacía). */
  presetKey?: string | null;
  onClose: () => void;
  onDone: (r: Recurring) => void;
};

/**
 * Una responsabilidad: lo que pagas cada mes sin que sea una deuda. Por dentro es un fijo de gasto: no mueve plata;
 * cuando lo pagas, lo marcas y ahí se anota el movimiento real (uno solo).
 */
export function ResponsibilityFormModal({ open, item = null, presets, presetKey = null, onClose, onDone }: Props) {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { accounts, scopeParams } = useFinanceContext();
  const defaultAccount = useMemo(() => {
    if (scopeParams.accountId && accounts.some((a) => a.id === scopeParams.accountId)) return scopeParams.accountId;
    const inBook = accounts.filter((a) => !scopeParams.book || a.type === scopeParams.book);
    return (inBook.find((a) => a.isDefault) ?? inBook.find((a) => a.kind !== "CREDIT_CARD") ?? inBook[0] ?? accounts[0])?.id ?? null;
  }, [accounts, scopeParams.accountId, scopeParams.book]);
  const [d, setD] = useState<Draft>(() => initial(item, defaultAccount));
  const [step, setStep] = useState<"pick" | "form">(item ? "form" : "pick");
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const today = todayKey();

  const applyPreset = (p: ResponsibilityPreset | null, base: Draft): Draft => {
    if (!p) return { ...base, preset: "otra" };
    const month = p.frequency === "YEARLY" ? Number(today.slice(5, 7)) : null;
    return { ...base, preset: p.key, name: p.name, categoryId: p.categoryId, estimated: p.estimated, frequency: p.frequency, month };
  };

  useEffect(() => {
    if (!open) return;
    const start = initial(item, defaultAccount);
    const p = presetKey ? (presets.find((x) => x.key === presetKey) ?? null) : null;
    setD(p ? applyPreset(p, start) : start);
    setStep(item || p ? "form" : "pick");
    setTried(false);
    // Solo al abrir.
  }, [open, item, presetKey]);

  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const account = accounts.find((a) => a.id === d.accountId) ?? null;
  const currency = account?.currency ?? "COP";
  const cents = currencyHasCents(currency);
  const money = (v: number) => formatMoneyIn(v, currency);
  const preset = presets.find((p) => p.key === d.preset) ?? null;
  const showFare = preset?.helper === "fare";
  const fare = fareTotal(d.fare, d.trips, d.days);
  const err = problem(d);
  const freq = d.frequency;

  // Una nueva mensual (o quincenal) cuyo día ya pasó: ¿cuenta también la de este mes?
  const thisMonthPassed =
    !item && (freq === "MONTHLY" || freq === "SEMIMONTHLY") && !!d.dayOfMonth && dayPassed(d.dayOfMonth, today);
  const startDate = item ? d.startDate : thisMonthPassed && d.includeThisMonth ? `${today.slice(0, 7)}-01` : freq === "WEEKLY" || freq === "DAYS" ? d.startDate : today;
  const first =
    item || !d.dayOfMonth
      ? null
      : freq === "MONTHLY"
        ? thisMonthPassed && d.includeThisMonth
          ? `${today.slice(0, 8)}${String(d.dayOfMonth).padStart(2, "0")}`
          : firstMonthly(d.dayOfMonth, today)
        : freq === "YEARLY" && d.month
          ? firstYearly(d.month, d.dayOfMonth, today)
          : null;

  const changeFare = (patch: Partial<Pick<Draft, "fare" | "trips" | "days">>) => {
    const next = { ...d, ...patch };
    const total = fareTotal(next.fare, next.trips, next.days);
    set({
      ...patch,
      ...(total !== null && next.fare && next.trips && next.days
        ? { amount: total, note: fareNote(next.fare, next.trips, next.days, money) }
        : {}),
    });
  };

  const save = async () => {
    setTried(true);
    if (err || !d.accountId || !d.amount) return;
    setSaving(true);
    const payload: RecurringPayload = {
      ...(item ? {} : { type: "EXPENSE" as const }),
      name: d.name.trim(),
      amount: d.amount,
      estimated: d.estimated,
      accountId: d.accountId,
      categoryId: d.categoryId,
      frequency: freq,
      intervalCount: d.intervalCount ?? 1,
      dayOfMonth: freq === "MONTHLY" || freq === "SEMIMONTHLY" || freq === "YEARLY" ? d.dayOfMonth : null,
      secondDay: freq === "SEMIMONTHLY" ? d.secondDay : null,
      month: freq === "YEARLY" ? d.month : null,
      startDate,
      endDate: freq === "ONCE" ? null : d.endDate,
      weekendShift: d.weekendShift,
      note: d.note.trim(),
      family: d.family,
    };
    try {
      const r = item ? await updateRecurring(item.id, payload) : await createRecurring(payload);
      message.success(item ? "Responsabilidad actualizada" : `Guardada: ${r.name}`);
      onDone(r);
      onClose();
    } catch (e) {
      message.error(apiErrorMessage(e, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  };

  const noAccounts = accounts.length === 0;
  const freqOptions = (BASIC_FREQ.includes(freq) ? BASIC_FREQ : [...BASIC_FREQ, freq]).map((f) => ({ value: f, label: FREQ_LABEL[f] }));

  return (
    <Modal
      open={open}
      title={item ? "Editar responsabilidad" : "Nueva responsabilidad"}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      onOk={() => void save()}
      onCancel={onClose}
      okButtonProps={{ disabled: step === "pick" || noAccounts }}
      destroyOnHidden
      width={580}
    >
      {noAccounts ? (
        <div className="ff-form-stack">
          <p className="ff-hint">Para anotar lo que pagas, primero crea la cuenta de donde sale la plata (por ejemplo, tu cuenta de ahorros).</p>
          <Button
            type="primary"
            onClick={() => {
              onClose();
              navigate("/app/fernance/accounts");
            }}
          >
            Ir a Cuentas
          </Button>
        </div>
      ) : step === "pick" ? (
        <div className="ff-form-stack">
          <p className="ff-hint">¿Qué pagas? Elige uno y solo escribes el valor y el día.</p>
          <div className="ff-chips ff-resp-presets" role="list" aria-label="Sugerencias">
            {presets.map((p) => (
              <button
                key={p.key}
                type="button"
                role="listitem"
                className="ff-pick"
                onClick={() => {
                  setD((x) => applyPreset(p, x));
                  setStep("form");
                }}
              >
                <span aria-hidden="true">{GROUP_ICONS[p.group] ?? "📌"}</span>
                {p.name}
              </button>
            ))}
            <button
              type="button"
              role="listitem"
              className="ff-pick"
              onClick={() => {
                setD((x) => applyPreset(null, x));
                setStep("form");
              }}
            >
              <span aria-hidden="true">✏️</span>
              Otra
            </button>
          </div>
        </div>
      ) : (
        <div className="ff-form-stack">
          {!item && (
            <button type="button" className="ff-linkbtn ff-resp-back" onClick={() => setStep("pick")}>
              <ArrowLeftOutlined /> Elegir otra
            </button>
          )}
          <Field id="ff-resp-name" label="¿Qué es?">
            <Input
              id="ff-resp-name"
              value={d.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder="Arriendo, luz, Netflix, pasajes…"
              maxLength={80}
            />
          </Field>

          {showFare && (
            <fieldset className="ff-resp-fare">
              <legend>Calcula tus pasajes</legend>
              <div className="ff-resp-fare__grid">
                <Field id="ff-resp-fare" label="Valor del pasaje">
                  <MoneyInput
                    id="ff-resp-fare"
                    cents={cents}
                    prefix={cents ? currency : "$"}
                    value={d.fare ?? undefined}
                    onChange={(v) => changeFare({ fare: v === null || v === undefined ? null : Number(v) })}
                  />
                </Field>
                <Field id="ff-resp-trips" label="Viajes al día">
                  <InputNumber
                    id="ff-resp-trips"
                    min={1}
                    max={12}
                    precision={0}
                    value={d.trips ?? undefined}
                    onChange={(v) => changeFare({ trips: v ?? null })}
                    style={{ width: "100%" }}
                  />
                </Field>
                <Field id="ff-resp-days" label="Días al mes">
                  <InputNumber
                    id="ff-resp-days"
                    min={1}
                    max={31}
                    precision={0}
                    value={d.days ?? undefined}
                    onChange={(v) => changeFare({ days: v ?? null })}
                    style={{ width: "100%" }}
                  />
                </Field>
              </div>
              <p className="ff-hint" aria-live="polite">
                {fare !== null && d.fare && d.trips && d.days
                  ? `${fareNote(d.fare, d.trips, d.days, money)} = ${money(fare)} al mes. Lo pasé al valor (lo puedes cambiar).`
                  : "Escribe el valor del pasaje: el total se pasa solo al valor."}
              </p>
            </fieldset>
          )}

          <Field id="ff-resp-amount" label={`Valor${freq === "YEARLY" ? " (cada año)" : freq === "SEMIMONTHLY" ? " (cada quincena)" : freq === "WEEKLY" ? " (cada semana)" : freq === "DAYS" ? " (cada vez)" : " (cada mes)"}${cents ? ` en ${currency}` : ""}`}>
            <MoneyInput
              id="ff-resp-amount"
              key={cents ? "c" : "p"}
              cents={cents}
              prefix={cents ? currency : "$"}
              value={d.amount ?? undefined}
              onChange={(v) => set({ amount: v === null || v === undefined ? null : Number(v) })}
            />
          </Field>
          <Checkbox checked={d.estimated} onChange={(e) => set({ estimated: e.target.checked })}>
            El valor cambia cada vez (es aproximado: cuando pagas, escribes el real)
          </Checkbox>

          <div className="ff-field">
            <span className="ff-field__label" id="ff-resp-freq-label">
              ¿Cada cuánto?
            </span>
            <div className="ff-chips" role="radiogroup" aria-labelledby="ff-resp-freq-label">
              {freqOptions.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={freq === o.value}
                  className="ff-pick"
                  onClick={() => {
                    const f = o.value;
                    set({
                      frequency: f,
                      // Lo que ya tenía si vuelve a su frecuencia; «cada 50» no se pasa de días a meses.
                      intervalCount: item?.frequency === f ? item.intervalCount : f === "DAYS" ? null : 1,
                      ...(f === "SEMIMONTHLY" ? { dayOfMonth: d.dayOfMonth && d.dayOfMonth <= 15 ? d.dayOfMonth : 15, secondDay: d.secondDay ?? 30 } : {}),
                      ...(f === "YEARLY" ? { month: d.month ?? Number(today.slice(5, 7)) } : {}),
                      ...((f === "WEEKLY" || f === "DAYS") && !item ? { startDate: today } : {}),
                    });
                  }}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          {(freq === "MONTHLY" || freq === "SEMIMONTHLY" || freq === "YEARLY") && (
            <div className="ff-grid2">
              {freq === "YEARLY" && (
                <Field id="ff-resp-month" label="Mes">
                  <Select
                    id="ff-resp-month"
                    value={d.month ?? undefined}
                    onChange={(v: number) => set({ month: v })}
                    options={MONTHS.map((m, i) => ({ value: i + 1, label: m }))}
                    style={{ width: "100%" }}
                  />
                </Field>
              )}
              <Field id="ff-resp-day" label={freq === "SEMIMONTHLY" ? "Primer día" : "Día en que lo pagas"} extra={freq !== "SEMIMONTHLY" ? "Si el mes es más corto, cae el último día." : undefined}>
                <InputNumber
                  id="ff-resp-day"
                  min={1}
                  max={31}
                  precision={0}
                  value={d.dayOfMonth ?? undefined}
                  onChange={(v) => set({ dayOfMonth: v ?? null })}
                  style={{ width: "100%" }}
                />
              </Field>
              {freq === "SEMIMONTHLY" && (
                <Field id="ff-resp-day2" label="Segundo día" extra="El 30 cae el último día en febrero.">
                  <InputNumber
                    id="ff-resp-day2"
                    min={2}
                    max={31}
                    precision={0}
                    value={d.secondDay ?? undefined}
                    onChange={(v) => set({ secondDay: v ?? null })}
                    style={{ width: "100%" }}
                  />
                </Field>
              )}
            </div>
          )}
          {freq === "DAYS" && (
            <EveryDaysFields
              idPrefix="ff-resp"
              days={d.intervalCount}
              startDate={d.startDate}
              startLabel={item ? "Contando desde" : "¿Cuándo lo vuelves a pagar?"}
              onDays={(v) => set({ intervalCount: v })}
              onStart={(v) => set({ startDate: v })}
            />
          )}
          {freq === "WEEKLY" && !item && (
            <Field id="ff-resp-start" label="Desde (ese día de la semana)">
              <DatePicker
                id="ff-resp-start"
                value={dayjs(d.startDate)}
                onChange={(x) => x && set({ startDate: x.format("YYYY-MM-DD") })}
                format="D MMM YYYY"
                allowClear={false}
                style={{ width: "100%" }}
              />
            </Field>
          )}
          {thisMonthPassed && d.dayOfMonth && (
            <Checkbox checked={d.includeThisMonth} onChange={(e) => set({ includeThisMonth: e.target.checked })}>
              Contar también la de {monthName(today.slice(0, 7))} (el {d.dayOfMonth} ya pasó): queda para que la marques como pagada
            </Checkbox>
          )}
          {first && (
            <p className="ff-hint" aria-live="polite">
              La primera vez: {fullDate(first)}.
            </p>
          )}

          <div className="ff-field">
            <span className="ff-field__label">Sale de</span>
            <AccountChips label="Cuenta" value={d.accountId} onChange={(id) => set({ accountId: id })} />
            {account?.kind === "CREDIT_CARD" && (
              <p className="ff-hint">Se carga a la tarjeta: lo pagas cuando pagas la tarjeta (no se cuenta dos veces).</p>
            )}
          </div>
          <div className="ff-field">
            <span className="ff-field__label">Categoría (opcional)</span>
            <CategoryChips kind="EXPENSE" value={d.categoryId} onChange={(id) => set({ categoryId: id })} />
          </div>
          <Checkbox checked={d.family} onChange={(e) => set({ family: e.target.checked })}>
            Es para tu familia (en Salud financiera y en la proyección va aparte)
          </Checkbox>

          <Collapse
            ghost
            size="small"
            items={[
              {
                key: "mas",
                label: "Más opciones",
                children: (
                  <div className="ff-form-stack">
                    {item && freq !== "DAYS" && (
                      <Field id="ff-resp-since" label="Desde">
                        <DatePicker
                          id="ff-resp-since"
                          value={dayjs(d.startDate)}
                          onChange={(x) => x && set({ startDate: x.format("YYYY-MM-DD") })}
                          format="D MMM YYYY"
                          allowClear={false}
                          style={{ width: "100%" }}
                        />
                      </Field>
                    )}
                    <Field id="ff-resp-end" label="Hasta (opcional)">
                      <DatePicker
                        id="ff-resp-end"
                        value={d.endDate ? dayjs(d.endDate) : null}
                        onChange={(x) => set({ endDate: x ? x.format("YYYY-MM-DD") : null })}
                        format="D MMM YYYY"
                        style={{ width: "100%" }}
                      />
                    </Field>
                    <div className="ff-field">
                      <span className="ff-field__label" id="ff-resp-weekend-label">
                        Si cae en fin de semana
                      </span>
                      <div className="ff-chips" role="radiogroup" aria-labelledby="ff-resp-weekend-label">
                        {WEEKEND.map((o) => (
                          <button
                            key={o.value}
                            type="button"
                            role="radio"
                            aria-checked={d.weekendShift === o.value}
                            className="ff-pick"
                            onClick={() => set({ weekendShift: o.value })}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <Input value={d.note} onChange={(e) => set({ note: e.target.value })} placeholder="Nota (opcional)" aria-label="Nota" maxLength={300} />
                  </div>
                ),
              },
            ]}
          />
          {tried && err && (
            <p className="ff-field__error" role="alert">
              {err}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
