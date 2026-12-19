import { App, DatePicker, Input, InputNumber, Modal, Segmented, Select, Switch } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { createGoal, updateGoal } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { GOAL_KIND_ICONS, GOAL_KIND_LABELS, goalPayload, goalProblem, isAmountGoal, type GoalDraft } from "../../forecast";
import { formatMoney } from "../../money";
import type { Goal, GoalKind, GoalsResponse } from "../../types";
import { Field } from "../credit/Field";
import { MoneyInput } from "../MoneyInput";

const KINDS = Object.keys(GOAL_KIND_LABELS) as GoalKind[];

function initial(g: Goal | null): GoalDraft {
  if (g)
    return {
      name: g.name,
      kind: g.kind,
      targetAmount: g.targetAmount,
      savedAmount: g.savedAmount,
      targetPct: g.targetPct,
      targetDate: g.targetDate,
      priority: g.priority,
      monthlyContribution: g.monthlyContribution,
      accountId: g.accountId,
      useAccountBalance: g.useAccountBalance,
      debtKeys: g.debtKeys,
      note: g.note ?? "",
    };
  return {
    name: "",
    kind: "EMERGENCY_FUND",
    targetAmount: null,
    savedAmount: 0,
    targetPct: null,
    targetDate: null,
    priority: 3,
    monthlyContribution: null,
    accountId: null,
    useAccountBalance: false,
    debtKeys: [],
    note: "",
  };
}

/** Crear o cambiar una meta. El tipo no cambia después de crearla (cambia lo que se mide). */
export function GoalFormModal({
  open,
  goal,
  debts,
  load,
  onClose,
  onDone,
}: {
  open: boolean;
  goal: Goal | null;
  debts: GoalsResponse["debts"];
  load: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { message } = App.useApp();
  const { accounts } = useFinanceContext();
  const today = todayKey();
  const [d, setD] = useState<GoalDraft>(() => initial(goal));
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (open) {
      setD(initial(goal));
      setTried(false);
    }
  }, [open, goal]);

  const set = (patch: Partial<GoalDraft>) => setD((x) => ({ ...x, ...patch }));
  const amount = isAmountGoal(d.kind);
  // Una meta va en una cuenta de plata (no en una tarjeta); lo de otra moneda se cuenta en pesos con la tasa.
  const cashAccounts = accounts.filter((a) => !a.archivedAt && a.kind !== "CREDIT_CARD");
  const problem = goalProblem(d, today);

  const save = async () => {
    setTried(true);
    if (problem) return;
    setSaving(true);
    try {
      const payload = goalPayload(d, !goal);
      if (goal) await updateGoal(goal.id, payload);
      else await createGoal(payload);
      message.success(goal ? "Meta actualizada" : "Meta creada");
      onDone();
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar la meta."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={goal ? "Cambiar meta" : "Nueva meta"}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      onOk={() => void save()}
      onCancel={onClose}
      destroyOnHidden
      width={560}
    >
      <div className="ff-form-stack">
        {!goal && (
          <div className="ff-field">
            <span className="ff-field__label">Qué quieres lograr</span>
            <div className="ff-chips" role="radiogroup" aria-label="Tipo de meta">
              {KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={d.kind === k}
                  className="ff-pick"
                  onClick={() => set({ kind: k })}
                >
                  <span aria-hidden="true">{GOAL_KIND_ICONS[k]}</span> {GOAL_KIND_LABELS[k]}
                </button>
              ))}
            </div>
          </div>
        )}
        <Field id="ff-goal-name" label="Nombre">
          <Input
            id="ff-goal-name"
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
            maxLength={80}
            placeholder={d.kind === "PURCHASE" ? "Moto, computador…" : d.kind === "DEBT_PAYOFF" ? "Salir de las tarjetas" : "Fondo de emergencia"}
            status={tried && !d.name.trim() ? "error" : undefined}
          />
        </Field>

        {amount && (
          <>
            <Field id="ff-goal-target" label="Cuánto quieres juntar">
              <MoneyInput id="ff-goal-target" prefix="$" value={d.targetAmount ?? undefined} onChange={(v) => set({ targetAmount: v === null || v === undefined ? null : Number(v) })} />
            </Field>
            <div className="ff-field">
              <span className="ff-field__label">Dónde está la plata (opcional)</span>
              <Select
                aria-label="Cuenta de la meta"
                allowClear
                value={d.accountId ?? undefined}
                onChange={(v?: string) => set({ accountId: v ?? null, ...(v ? {} : { useAccountBalance: false }) })}
                options={cashAccounts.map((a) => ({ value: a.id, label: a.currency === "COP" ? a.name : `${a.name} (${a.currency}, en pesos con la tasa)` }))}
                placeholder="Sin cuenta: lo llevas a mano"
              />
              {d.accountId && (
                <label className="ff-field--switch" htmlFor="ff-goal-usebal">
                  <Switch id="ff-goal-usebal" size="small" checked={d.useAccountBalance} onChange={(v) => set({ useAccountBalance: v })} />
                  <span>Lo que llevo es el saldo de esa cuenta</span>
                </label>
              )}
            </div>
            {!(d.useAccountBalance && d.accountId) && (
              <Field id="ff-goal-saved" label="Lo que ya llevas">
                <MoneyInput id="ff-goal-saved" allowZero prefix="$" value={d.savedAmount ?? 0} onChange={(v) => set({ savedAmount: v === null || v === undefined ? 0 : Number(v) })} />
              </Field>
            )}
            <Field id="ff-goal-monthly" label="Lo que piensas aportar al mes (opcional)">
              <MoneyInput
                id="ff-goal-monthly"
                prefix="$"
                value={d.monthlyContribution ?? undefined}
                onChange={(v) => set({ monthlyContribution: v === null || v === undefined ? null : Number(v) })}
              />
            </Field>
          </>
        )}

        {d.kind === "DEBT_PAYOFF" && (
          <div className="ff-field">
            <span className="ff-field__label">Qué deudas</span>
            <Select
              mode="multiple"
              aria-label="Deudas de la meta"
              value={d.debtKeys}
              onChange={(v: string[]) => set({ debtKeys: v })}
              options={debts.map((x) => ({ value: x.key, label: `${x.kind === "card" ? "💳" : "🏦"} ${x.name} · ${formatMoney(x.balanceCop)}` }))}
              placeholder="Todas tus deudas"
            />
            <p className="ff-field__extra">
              {goal ? "Si cambias las deudas, lo que se debía al empezar se vuelve a contar con lo de hoy." : "El avance se mide con lo que debes hoy y lo que vas pagando."}
            </p>
          </div>
        )}

        {d.kind === "DEBT_LOAD" && (
          <Field id="ff-goal-pct" label="La carga que quieres (cuotas ÷ ingresos fijos)" extra={load !== null ? `Hoy: ${Number(load).toFixed(1).replace(".", ",")} %` : undefined}>
            <InputNumber
              id="ff-goal-pct"
              min={1}
              max={100}
              precision={2}
              suffix="%"
              value={d.targetPct ?? undefined}
              onChange={(v) => set({ targetPct: v === null || v === undefined ? null : Number(v) })}
              style={{ width: "100%" }}
            />
          </Field>
        )}

        <div className="ff-grid2">
          <Field id="ff-goal-date" label="Para cuándo (opcional)">
            <DatePicker
              id="ff-goal-date"
              format="D MMM YYYY"
              value={d.targetDate ? dayjs(d.targetDate) : null}
              onChange={(x) => set({ targetDate: x ? x.format("YYYY-MM-DD") : null })}
              disabledDate={(x) => !x.isAfter(dayjs(today), "day")}
              style={{ width: "100%" }}
            />
          </Field>
          <div className="ff-field">
            <span className="ff-field__label">Prioridad (1 es la más importante)</span>
            <Segmented
              aria-label="Prioridad"
              block
              value={d.priority}
              onChange={(v) => set({ priority: Number(v) })}
              options={[1, 2, 3, 4, 5].map((p) => ({ value: p, label: String(p) }))}
            />
          </div>
        </div>
        <Input value={d.note} onChange={(e) => set({ note: e.target.value })} placeholder="Nota (opcional)" aria-label="Nota" maxLength={300} />
        {tried && problem && (
          <p className="ff-field__error" role="alert">
            {problem}
          </p>
        )}
      </div>
    </Modal>
  );
}
