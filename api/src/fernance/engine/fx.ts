import { isDateKey, type DateKey } from './dates';
import {
  cents,
  dec,
  decOrNull,
  moneyStr,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError } from './errors';

/**
 * Monedas: pesos, dólares y euros. Una tasa es siempre «pesos por 1 dólar» o «pesos por 1 euro». Cada cuenta lleva una
 * sola moneda; los totales en pesos usan la tasa del movimiento si la tiene (la real de ese pago) o la de referencia
 * vigente en su fecha. Así, una tasa nueva nunca cambia lo que ya pasó.
 */

export const CURRENCIES = ['COP', 'USD', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];
export const BASE_CURRENCY: Currency = 'COP';

export const FX_SOURCES = ['MANUAL', 'TRM', 'BUDGET'] as const;
export type FxSource = (typeof FX_SOURCES)[number];

export interface FxRateRow {
  currency: string;
  date: DateKey;
  rate: DecLike;
  source: FxSource;
}

export interface PickedRate {
  rate: string;
  date: DateKey;
  source: FxSource;
  /** No había una tasa en esa fecha o antes: se usó la más antigua que hay. */
  approximate: boolean;
}

export function isCurrency(value: unknown): value is Currency {
  return (
    typeof value === 'string' &&
    (CURRENCIES as readonly string[]).includes(value)
  );
}

/** Rango razonable de una tasa (pesos por unidad): evita un cero de más o de menos. */
export function checkFxRate(rate: DecLike, field = 'rate') {
  const r = dec(rate);
  if (r.lte(0) || r.lt(100) || r.gt(100000))
    throw new EngineError(
      'RATE_OUT_OF_RANGE',
      'La tasa de cambio debe estar entre $ 100 y $ 100.000 por unidad.',
      field,
    );
}

/**
 * La tasa vigente de una moneda en una fecha: la más reciente en esa fecha o antes. `kind`:
 * - REFERENCE: las escritas por ti y la TRM (si el mismo día hay las dos, gana la tuya).
 * - BUDGET: las de presupuesto; si no hay ninguna, la de referencia.
 * Sin `on`, la más reciente de todas.
 */
export function pickRate(
  rows: FxRateRow[],
  currency: string,
  kind: 'REFERENCE' | 'BUDGET',
  on?: DateKey | null,
): PickedRate | null {
  if (currency === BASE_CURRENCY)
    return {
      rate: '1',
      date: on ?? '1900-01-01',
      source: 'MANUAL',
      approximate: false,
    };
  const wanted = (s: FxSource) =>
    kind === 'BUDGET' ? s === 'BUDGET' : s === 'MANUAL' || s === 'TRM';
  const list = rows
    .filter((r) => r.currency === currency && wanted(r.source))
    .sort((a, b) =>
      a.date === b.date
        ? a.source === 'MANUAL'
          ? 1
          : -1
        : a.date.localeCompare(b.date),
    );
  if (!list.length)
    return kind === 'BUDGET' ? pickRate(rows, currency, 'REFERENCE', on) : null;
  let chosen: FxRateRow | null = null;
  for (const r of list) {
    if (on && r.date > on) break;
    chosen = r;
  }
  if (!chosen) {
    const first = list[0];
    return {
      rate: dec(first.rate).toFixed(),
      date: first.date,
      source: first.source,
      approximate: true,
    };
  }
  return {
    rate: dec(chosen.rate).toFixed(),
    date: chosen.date,
    source: chosen.source,
    approximate: false,
  };
}

/** Un valor en pesos (centavos, mitad hacia arriba). En pesos, el mismo valor. */
export function toBase(
  amount: DecLike,
  currency: string,
  rate: DecLike | null | undefined,
): Dec | null {
  if (currency === BASE_CURRENCY) return cents(amount);
  const r = decOrNull(rate ?? null);
  if (r === null) return null;
  return cents(dec(amount).times(r));
}

/**
 * La tasa real de una transferencia entre monedas: pesos por 1 unidad de la otra moneda. Sale de lo que salió y lo
 * que llegó. Entre dólares y euros no hay pesos de por medio: null (los pesos salen de la tasa de referencia).
 */
export function transferFxRate(
  fromCurrency: string,
  amount: DecLike,
  toCurrency: string,
  toAmount: DecLike,
): Dec | null {
  const a = dec(amount);
  const b = dec(toAmount);
  if (a.lte(0) || b.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'Lo que sale y lo que llega deben ser mayores que cero.',
      'toAmount',
    );
  if (fromCurrency === toCurrency) return null;
  if (fromCurrency === BASE_CURRENCY) return a.div(b).toDecimalPlaces(4);
  if (toCurrency === BASE_CURRENCY) return b.div(a).toDecimalPlaces(4);
  return null;
}

export interface FxScenario {
  label: string;
  rate: string;
  /** El valor en pesos con esa tasa. */
  base: string;
  /** Diferencia contra el primer escenario (el presupuesto o la referencia). */
  difference: string;
}

/**
 * ¿Cuánto serían en pesos USD 870 con distintas tasas? El primero es la base de comparación. Si no se dan tasas,
 * salen: presupuesto, referencia, referencia ± 5 % y ± 10 %.
 */
export function fxScenarios(input: {
  amount: DecLike;
  currency: string;
  reference?: DecLike | null;
  budget?: DecLike | null;
  rates?: { label: string; rate: DecLike }[];
}): FxScenario[] {
  if (!isCurrency(input.currency) || input.currency === BASE_CURRENCY)
    throw new EngineError(
      'INVALID_INPUT',
      'La moneda debe ser dólares o euros.',
      'currency',
    );
  const amount = dec(input.amount);
  if (amount.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'El valor debe ser mayor que cero.',
      'amount',
    );
  let list = input.rates ?? [];
  if (!list.length) {
    const ref = decOrNull(input.reference ?? null);
    const budget = decOrNull(input.budget ?? null);
    if (budget) list.push({ label: 'Tu presupuesto', rate: budget });
    if (ref) {
      list.push({ label: 'Hoy (referencia)', rate: ref });
      for (const p of [-10, -5, 5, 10])
        list.push({
          label: `Si ${p < 0 ? 'baja' : 'sube'} ${Math.abs(p)} %`,
          rate: ref.times(1 + p / 100).toDecimalPlaces(2),
        });
    }
  }
  if (!list.length)
    throw new EngineError(
      'MISSING_DATA',
      'Falta una tasa de cambio: escribe la de hoy o una de presupuesto.',
      'rate',
    );
  list = list.slice(0, 12);
  list.forEach((s, i) => checkFxRate(s.rate, `rates.${i}.rate`));
  const first = cents(amount.times(dec(list[0].rate)));
  return list.map((s) => {
    const base = cents(amount.times(dec(s.rate)));
    return {
      label: s.label,
      rate: dec(s.rate).toFixed(),
      base: moneyStr(base),
      difference: moneyStr(base.minus(first)),
    };
  });
}

/**
 * Presupuesto contra realidad: los pagos ya hechos en otra moneda, con la tasa que se presupuestó y la real.
 * Positivo = costó más de lo presupuestado.
 */
export function budgetVsActual(
  payments: { date: DateKey; foreignAmount: DecLike; baseAmount: DecLike }[],
  budgetRate: DecLike,
): {
  foreign: string;
  budgeted: string;
  actual: string;
  difference: string;
  averageRate: string | null;
} {
  let foreign = ZERO;
  let actual = ZERO;
  for (const p of payments) {
    if (!isDateKey(p.date)) continue;
    foreign = foreign.plus(dec(p.foreignAmount));
    actual = actual.plus(dec(p.baseAmount));
  }
  const budgeted = cents(foreign.times(dec(budgetRate)));
  return {
    foreign: moneyStr(foreign),
    budgeted: moneyStr(budgeted),
    actual: moneyStr(actual),
    difference: moneyStr(actual.minus(budgeted)),
    averageRate: foreign.gt(0)
      ? actual.div(foreign).toDecimalPlaces(2).toFixed(2)
      : null,
  };
}
