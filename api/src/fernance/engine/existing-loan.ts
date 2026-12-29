import {
  addMonthsKey,
  isDateKey,
  longDateEs,
  monthsBetween,
  type DateKey,
} from './dates';
import {
  cents,
  decOrNull,
  HUNDRED,
  moneyStr,
  ZERO,
  type DecLike,
} from './decimal';
import { info, warning, type EngineMessage } from './errors';
import { fmtMoney, pesosTolerance } from './format';

/** Diferencia que se acepta al cuadrar la deuda a la fecha: un peso (redondeos del banco). */
const DEBT_TOLERANCE_PESOS = 1;

export interface DebtCheckInput {
  principal: DecLike;
  accruedInterest?: DecLike | null;
  lateInterest?: DecLike | null;
  otherAccrued?: DecLike | null;
  /** Lo causado de todos los seguros y cargos. */
  chargesAccrued?: DecLike | null;
  declaredDebt?: DecLike | null;
}

/** ¿La deuda a la fecha que dio el banco cuadra con capital + intereses + seguros + mora + otros? */
export function checkDeclaredDebt(input: DebtCheckInput) {
  const parts = [
    input.principal,
    input.accruedInterest,
    input.lateInterest,
    input.otherAccrued,
    input.chargesAccrued,
  ].map((v) => decOrNull(v ?? null) ?? ZERO);
  const expected = cents(parts.reduce((s, v) => s.plus(v), ZERO));
  const declared = decOrNull(input.declaredDebt ?? null);
  if (!declared)
    return {
      expected: moneyStr(expected),
      declared: null,
      difference: null,
      matches: null,
      message: null,
    };
  const difference = cents(declared.minus(expected));
  const matches = difference.abs().lte(pesosTolerance(DEBT_TOLERANCE_PESOS));
  const message: EngineMessage = matches
    ? info(
        'DEBT_MISMATCH',
        `La deuda a la fecha cuadra: capital + intereses + seguros y cargos = ${fmtMoney(expected)}.`,
        'declaredDebt',
      )
    : warning(
        'DEBT_MISMATCH',
        `La deuda que escribiste (${fmtMoney(declared)}) no cuadra con capital + intereses + seguros + mora (${fmtMoney(expected)}): hay una diferencia de ${fmtMoney(difference.abs())}. Revisa los valores del extracto.`,
        'declaredDebt',
      );
  return {
    expected: moneyStr(expected),
    declared: moneyStr(declared),
    difference: moneyStr(difference),
    matches,
    message,
  };
}

/**
 * Cuotas que faltan según el plazo original: cuenta los periodos desde la primera cuota del contrato
 * (un periodo después del desembolso) hasta la próxima cuota. Es una estimación: la persona la confirma.
 */
export function estimateRemainingPeriods(input: {
  disbursementDate: DateKey;
  originalTermPeriods: number;
  nextDueDate: DateKey;
  periodMonths?: number;
}): { remaining: number; elapsed: number; assumption: string } | null {
  const p = input.periodMonths ?? 1;
  if (!isDateKey(input.disbursementDate) || !isDateKey(input.nextDueDate))
    return null;
  if (input.nextDueDate <= input.disbursementDate) return null;
  const firstContractDue = addMonthsKey(input.disbursementDate, p);
  const elapsed = Math.max(
    0,
    Math.floor(monthsBetween(firstContractDue, input.nextDueDate) / p),
  );
  const remaining = input.originalTermPeriods - elapsed;
  if (remaining < 1) return null;
  return {
    remaining,
    elapsed,
    assumption: `Calculé que te quedan ${remaining} cuotas: el crédito era a ${input.originalTermPeriods} desde el ${longDateEs(input.disbursementDate)} y ya pasaron ${elapsed} (supuse cuotas seguidas, sin periodos de gracia). Confírmalo con tu extracto.`,
  };
}

/** Cuánto capital se ha pagado (capital original − capital pendiente) y qué porcentaje es. */
export function capitalProgress(
  original: DecLike | null,
  current: DecLike | null,
) {
  const o = decOrNull(original ?? null);
  const c = decOrNull(current ?? null);
  if (!o || !c || o.lte(0)) return { amortized: null, percent: null };
  const amortized = cents(o.minus(c));
  const pct = amortized.div(o).times(HUNDRED).toDecimalPlaces(1);
  return {
    amortized: moneyStr(amortized.isNegative() ? ZERO : amortized),
    percent: pct.isNegative() ? '0' : pct.gt(100) ? '100' : pct.toString(),
  };
}
