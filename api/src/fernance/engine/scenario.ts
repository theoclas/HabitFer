import { annuityPayment } from './annuity';
import { addDaysKey, addMonthsKey, isDateKey, type DateKey } from './dates';
import { cents, dec, decOrNull, type DecLike } from './decimal';
import { EngineError } from './errors';
import { fmtMoney } from './format';
import type { DebtDue, DebtSpec, PlanStepSpec } from './plan-projection';
import type { ProjectionEvent } from './projection';
import { MAX_PERIODS } from './types';

/**
 * Escenarios del simulador: cambios que se aplican sobre COPIAS de tus deudas y de tu plata (abonos, pagos
 * mensuales, liquidar, cambio de tasa, refinanciar, una deuda nueva, ingresos y gastos). Nunca tocan lo real.
 */

export const SCENARIO_CHANGE_KINDS = [
  'EXTRA_PAYMENT',
  'MONTHLY_PAYMENT',
  'PAYOFF',
  'RATE_CHANGE',
  'REFINANCE',
  'NEW_DEBT',
  'INCOME_ONCE',
  'EXPENSE_ONCE',
  'INCOME_MONTHLY',
  'EXPENSE_MONTHLY',
] as const;
export type ScenarioChangeKind = (typeof SCENARIO_CHANGE_KINDS)[number];

export const SCENARIO_CHANGE_NAMES: Record<ScenarioChangeKind, string> = {
  EXTRA_PAYMENT: 'Abono',
  MONTHLY_PAYMENT: 'Pago mensual',
  PAYOFF: 'Liquidar',
  RATE_CHANGE: 'Cambio de tasa',
  REFINANCE: 'Refinanciar',
  NEW_DEBT: 'Deuda nueva',
  INCOME_ONCE: 'Ingreso de una vez',
  EXPENSE_ONCE: 'Gasto de una vez',
  INCOME_MONTHLY: 'Ingreso mensual',
  EXPENSE_MONTHLY: 'Gasto mensual',
};

const DEBT_KINDS: ScenarioChangeKind[] = [
  'EXTRA_PAYMENT',
  'MONTHLY_PAYMENT',
  'PAYOFF',
  'RATE_CHANGE',
  'REFINANCE',
];

export interface ScenarioChange {
  kind: ScenarioChangeKind;
  /** La deuda: «credit:<id>» o «card:<id>». */
  debtKey?: string | null;
  amount?: DecLike | null;
  /** La fecha (o desde). */
  date?: DateKey | null;
  /** Hasta (pagos, ingresos y gastos mensuales), incluida. */
  endDate?: DateKey | null;
  /** Tasa efectiva anual en fracción (0.2925 = 29,25 % E.A.). */
  eaRate?: DecLike | null;
  termMonths?: number | null;
  /** El nombre (deuda nueva) o una etiqueta. */
  name?: string | null;
}

export interface AppliedScenario {
  specs: DebtSpec[];
  /** Ingresos y gastos del escenario (para la proyección de la plata). */
  cash: ProjectionEvent[];
  /** Lo que no se pudo aplicar (una deuda que ya no está). */
  notes: string[];
  /** Las claves de las deudas nuevas. */
  newDebts: string[];
}

/** E.A. → mensual: (1 + EA)^(1/12) − 1. */
export const monthlyFromEa = (ea: DecLike) =>
  dec(1).plus(ea).pow(dec(1).div(12)).minus(1);

export function checkChange(c: ScenarioChange, i: number) {
  const field = `changes.${i}`;
  if (!SCENARIO_CHANGE_KINDS.includes(c.kind))
    throw new EngineError(
      'INVALID_INPUT',
      'Un cambio del escenario no es válido.',
      field,
    );
  if (!c.date || !isDateKey(c.date))
    throw new EngineError(
      'MISSING_DATA',
      'Falta la fecha de un cambio.',
      `${field}.date`,
    );
  if (c.endDate && (!isDateKey(c.endDate) || c.endDate < c.date))
    throw new EngineError(
      'DATE_ORDER',
      'En un cambio, «hasta» va después de «desde».',
      `${field}.endDate`,
    );
  if (DEBT_KINDS.includes(c.kind) && !c.debtKey)
    throw new EngineError(
      'MISSING_DATA',
      'Elige la deuda del cambio.',
      `${field}.debtKey`,
    );
  const needsAmount = !['PAYOFF', 'RATE_CHANGE', 'REFINANCE'].includes(c.kind);
  const a = decOrNull(c.amount ?? null);
  if (needsAmount && (a === null || a.lte(0)))
    throw new EngineError(
      'INVALID_INPUT',
      'El valor debe ser mayor que cero.',
      `${field}.amount`,
    );
  if (['RATE_CHANGE', 'REFINANCE', 'NEW_DEBT'].includes(c.kind)) {
    const ea = decOrNull(c.eaRate ?? null);
    if (ea === null || ea.lt(0) || ea.gt(10))
      throw new EngineError(
        'RATE_OUT_OF_RANGE',
        'La tasa va de 0 % a 1.000 % E.A.',
        `${field}.eaRate`,
      );
  }
  if (['REFINANCE', 'NEW_DEBT'].includes(c.kind)) {
    const t = c.termMonths;
    if (!t || !Number.isInteger(t) || t < 1 || t > MAX_PERIODS)
      throw new EngineError(
        'INVALID_INPUT',
        'El plazo va de 1 a 600 meses.',
        `${field}.termMonths`,
      );
  }
}

/** Fechas mensuales desde `from` (el mismo día; fin de mes si el mes es más corto) hasta `until`. */
export function monthlyDates(from: DateKey, until: DateKey): DateKey[] {
  const out: DateKey[] = [];
  for (let n = 0; n <= MAX_PERIODS; n++) {
    const d = addMonthsKey(from, n);
    if (d > until) break;
    out.push(d);
  }
  return out;
}

/** Aplica los cambios a copias de las deudas. `until`: hasta dónde se miran los ingresos y gastos mensuales. */
export function applyScenario(
  specs: DebtSpec[],
  changes: ScenarioChange[],
  ctx: { today: DateKey; until: DateKey },
): AppliedScenario {
  changes.forEach(checkChange);
  const copies: DebtSpec[] = specs.map((s) => ({
    ...s,
    steps: s.steps.map((st) => ({ ...st })),
    dues: s.dues.map((d) => ({ ...d })),
  }));
  const byKey = new Map(copies.map((s) => [s.key, s]));
  const cash: ProjectionEvent[] = [];
  const notes: string[] = [];
  const newDebts: string[] = [];

  changes.forEach((c, i) => {
    const date = c.date as DateKey;
    const amount = decOrNull(c.amount ?? null);
    const label = c.name?.trim() || null;
    if (DEBT_KINDS.includes(c.kind)) {
      const spec = byKey.get(c.debtKey as string);
      if (!spec) {
        notes.push(
          `Un cambio («${label ?? 'sin nombre'}») es de una deuda que ya no está: no se tuvo en cuenta.`,
        );
        return;
      }
      if (c.kind === 'EXTRA_PAYMENT') {
        spec.steps.push({
          kind: 'ONE_TIME',
          amount: cents(amount as DecLike).toFixed(2),
          startDate: date,
          label:
            label ??
            `Abono de ${fmtMoney(cents(amount as DecLike))} (simulado)`,
        });
      } else if (c.kind === 'MONTHLY_PAYMENT') {
        // El pago mensual nuevo reemplaza los pagos mensuales del plan desde esa fecha.
        const kept: PlanStepSpec[] = [];
        for (const st of spec.steps) {
          // Un paso sin valor solo dice qué día se paga: también vale para el pago nuevo.
          if (st.kind !== 'RECURRING' || (st.amount ?? null) === null) {
            kept.push(st);
            continue;
          }
          if (st.startDate && st.startDate >= date) continue;
          const dayBefore = addDaysKey(date, -1);
          kept.push({
            ...st,
            endDate:
              st.endDate && st.endDate < dayBefore ? st.endDate : dayBefore,
          });
        }
        kept.push({
          kind: 'RECURRING',
          amount: cents(amount as DecLike).toFixed(2),
          startDate: date,
          endDate: c.endDate ?? null,
          label: label ?? 'Pago mensual (simulado)',
        });
        spec.steps = kept;
      } else if (c.kind === 'PAYOFF') {
        spec.steps.push({
          kind: 'PAYOFF',
          startDate: date,
          label: label ?? 'Liquidar (simulado)',
        });
      } else {
        spec.repricing = {
          from: date,
          monthlyRate: monthlyFromEa(c.eaRate as DecLike).toString(),
          termMonths: c.kind === 'REFINANCE' ? c.termMonths : null,
        };
      }
      return;
    }
    if (c.kind === 'NEW_DEBT') {
      const key = `new:${i}`;
      const rate = monthlyFromEa(c.eaRate as DecLike);
      const principal = cents(amount as DecLike);
      const term = c.termMonths as number;
      const installment = cents(annuityPayment(principal, rate, term));
      const dues: DebtDue[] = Array.from({ length: term }, (_, k) => ({
        date: addMonthsKey(date, k),
        amount: installment.toFixed(2),
      }));
      copies.push({
        key,
        name: label ?? 'Deuda nueva',
        balance: principal.toFixed(2),
        monthlyRate: rate.toString(),
        dues,
        duesCloseDebt: true,
        firstPaymentDate: date,
        paymentDay: Number(date.slice(8, 10)),
        steps: [],
        today: ctx.today,
      });
      newDebts.push(key);
      return;
    }
    const sign =
      c.kind === 'INCOME_ONCE' || c.kind === 'INCOME_MONTHLY' ? 1 : -1;
    const v = cents(amount as DecLike).times(sign);
    if (c.kind === 'INCOME_ONCE' || c.kind === 'EXPENSE_ONCE') {
      cash.push({
        date,
        amount: v.toFixed(2),
        line: sign > 0 ? 'EXTRA_INCOME' : 'OTHER_OUT',
        label: label ?? (sign > 0 ? 'Ingreso (simulado)' : 'Gasto (simulado)'),
        ref: `scenario:${i}`,
      });
      return;
    }
    const until = c.endDate && c.endDate < ctx.until ? c.endDate : ctx.until;
    for (const d of monthlyDates(date, until))
      cash.push({
        date: d,
        amount: v.toFixed(2),
        line: sign > 0 ? 'INCOME' : 'FIXED',
        label:
          label ??
          (sign > 0
            ? 'Ingreso mensual (simulado)'
            : 'Gasto mensual (simulado)'),
        ref: `scenario:${i}`,
      });
  });
  return { specs: copies, cash, notes, newDebts };
}
