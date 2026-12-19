import { annuityPrincipal } from './annuity';
import {
  cents,
  dec,
  decOrNull,
  maxDec,
  minDec,
  moneyStr,
  ZERO,
  type DecLike,
} from './decimal';
import { EngineError } from './errors';
import { fmtMoney, fmtPercent } from './format';
import { MAX_PERIODS } from './types';

/**
 * Capacidad de endeudamiento: cuánto más podrías pagar cada mes en deudas. Dos márgenes y se usa el más prudente:
 * por carga (tu ingreso por el límite que escoges, menos lo que ya pagas) y por flujo de caja (lo que te queda de
 * verdad después de lo esencial, la familia, las cuotas, el ahorro y la reserva). Es una estimación personal: no es
 * un puntaje ni una probabilidad de aprobación.
 */

export interface CapacityInput {
  /** Ingreso neto recurrente al mes. */
  income: DecLike;
  /** Cuotas y pagos obligatorios de hoy al mes. */
  payments: DecLike;
  /** Gastos esenciales al mes (fijos y variables). */
  essential: DecLike;
  /** Responsabilidades familiares al mes. */
  family: DecLike;
  /** Ahorro mínimo que quieres guardar al mes. */
  minSavings: DecLike;
  /** Lo que apartas cada mes para tu reserva de seguridad. */
  reserve: DecLike;
  /** Hasta qué % de tu ingreso quieres pagar en deudas. */
  limitPct: DecLike;
}

export const CAPACITY_WARNING =
  'Es una estimación personal para planear. La aprobación de un crédito depende de otros factores (tu historial, los ingresos que puedas demostrar y las políticas de cada entidad): esto no es un puntaje ni una probabilidad de aprobación.';

export function debtCapacity(x: CapacityInput) {
  const values = {
    income: x.income,
    payments: x.payments,
    essential: x.essential,
    family: x.family,
    minSavings: x.minSavings,
    reserve: x.reserve,
  };
  for (const [field, v] of Object.entries(values))
    if (decOrNull(v) === null || dec(v).lt(0))
      throw new EngineError(
        'INVALID_INPUT',
        'Los valores no pueden ser negativos.',
        field,
      );
  const limit = dec(x.limitPct);
  if (limit.lte(0) || limit.gt(100))
    throw new EngineError(
      'INVALID_INPUT',
      'El límite va de 1 % a 100 %.',
      'limitPct',
    );
  const income = cents(x.income);
  const payments = cents(x.payments);
  const essential = cents(x.essential);
  const family = cents(x.family);
  const minSavings = cents(x.minSavings);
  const reserve = cents(x.reserve);

  const byLoadLimit = cents(income.times(limit).div(100));
  const byLoad = byLoadLimit.minus(payments);
  const byFlow = income
    .minus(essential)
    .minus(family)
    .minus(payments)
    .minus(minSavings)
    .minus(reserve);
  const margin = maxDec(minDec(byLoad, byFlow), ZERO);
  const binding = byLoad.lte(byFlow) ? 'LOAD' : 'CASHFLOW';
  const steps = [
    `Por carga: ${fmtMoney(income)} × ${fmtPercent(limit.div(100), limit.isInteger() ? 0 : 2)} − ${fmtMoney(payments)} de cuotas = ${fmtMoney(byLoad)}.`,
    `Por flujo de caja: ${fmtMoney(income)} − ${fmtMoney(essential)} esenciales − ${fmtMoney(family)} de familia − ${fmtMoney(payments)} de cuotas − ${fmtMoney(minSavings)} de ahorro − ${fmtMoney(reserve)} de reserva = ${fmtMoney(byFlow)}.`,
    margin.gt(0)
      ? `Tu margen prudente es el menor de los dos: ${fmtMoney(margin)} al mes ${binding === 'LOAD' ? '(lo limita tu carga)' : '(lo limita tu flujo de caja)'}.`
      : 'Hoy no tienes margen para una cuota nueva: cualquier deuda más te dejaría sin cubrir lo que necesitas.',
  ];
  const warnings: string[] = [CAPACITY_WARNING];
  if (income.isZero())
    warnings.unshift(
      'Sin ingresos anotados no hay capacidad que calcular: escribe tu ingreso neto.',
    );
  if (byFlow.lt(0))
    warnings.unshift(
      `Hoy lo que sale (${fmtMoney(income.minus(byFlow))}) es más que lo que entra: te faltan ${fmtMoney(byFlow.neg())} al mes.`,
    );
  return {
    byLoad: { limit: moneyStr(byLoadLimit), margin: moneyStr(byLoad) },
    byCashflow: { margin: moneyStr(byFlow) },
    margin: moneyStr(margin),
    binding,
    steps,
    warnings,
  };
}

/** Cuánto crédito se paga con una cuota (anualidad), con una tasa mensual y un plazo en meses. */
export function loanForPayment(
  payment: DecLike,
  monthlyRate: DecLike,
  months: number,
): string {
  if (!Number.isInteger(months) || months < 1 || months > MAX_PERIODS)
    throw new EngineError(
      'INVALID_INPUT',
      'El plazo va de 1 a 600 meses.',
      'months',
    );
  const i = dec(monthlyRate);
  if (i.lt(0) || i.gt('0.25'))
    throw new EngineError(
      'RATE_OUT_OF_RANGE',
      'La tasa mensual debe estar entre 0 % y 25 %.',
      'rate',
    );
  const c = cents(payment);
  if (c.lte(0)) return '0.00';
  return moneyStr(cents(annuityPrincipal(c, i, months)));
}
