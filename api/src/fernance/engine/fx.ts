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
  /** Cuándo se guardó o se cambió (milisegundos): el mismo día manda la última que tocó la persona. */
  updatedAt?: number;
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
 * El orden de las tasas de referencia: por fecha y, el mismo día, la última que se guardó (la que escribiste o la TRM
 * que trajiste). Si no se sabe cuál fue la última, manda la escrita a mano.
 */
export function compareRates(a: FxRateRow, b: FxRateRow): number {
  if (a.date !== b.date) return a.date.localeCompare(b.date);
  if (a.updatedAt && b.updatedAt && a.updatedAt !== b.updatedAt)
    return a.updatedAt - b.updatedAt;
  return Number(a.source === 'MANUAL') - Number(b.source === 'MANUAL');
}

/**
 * La tasa vigente de una moneda en una fecha: la más reciente en esa fecha o antes. `kind`:
 * - REFERENCE: las escritas por ti y la TRM (si el mismo día hay las dos, la última que guardaste).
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
    .sort(compareRates);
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

// ——— Créditos en otra moneda ———

/** Cómo salió de la cuenta un pago de un crédito, cuando el crédito o la cuenta no están en pesos. */
export interface CreditExchange {
  /** Lo que salió de la cuenta, en su moneda (null = está en la misma moneda del crédito: lo mismo que se pagó). */
  accountAmount: string | null;
  /** Pesos por unidad de la moneda que no es pesos (null = todo en pesos, o falta la tasa). */
  rate: string | null;
  rateDate: DateKey | null;
  /** La tasa es la del cambio que se hizo de verdad. false = la de referencia de ese día (el valor es estimado). */
  real: boolean;
  /** Faltaba decir lo que salió: se calculó con la tasa de referencia, solo para proponerlo. */
  suggested: boolean;
}

/** Lo que se paga, en la moneda de la cuenta: sin centavos en pesos. */
const inAccount = (v: Dec, currency: string) =>
  currency === BASE_CURRENCY ? v.toDecimalPlaces(0) : cents(v);

/**
 * El cambio de un pago (créditos en otra moneda). `amount` va en la moneda del crédito. Una sola regla:
 * - misma moneda: sale lo mismo; la tasa de referencia de ese día se guarda para saber cuántos pesos eran;
 * - pesos de un lado: la tasa real sale de lo que salió de la cuenta (o, si se dice la tasa, lo que salió sale de ella);
 * - entre dólares y euros: hay que decir cuánto salió; los pesos salen de la tasa de referencia.
 * Sin lo que salió ni la tasa, se propone con la de referencia (`suggested`): quien guarda decide si la acepta.
 */
export function creditExchange(input: {
  creditCurrency: string;
  amount: DecLike;
  accountCurrency: string;
  accountAmount?: DecLike | null;
  rate?: DecLike | null;
  /** La tasa de referencia de la moneda que no es pesos (la del crédito, si ninguna lo es) en la fecha del pago. */
  reference?: Pick<PickedRate, 'rate' | 'date'> | null;
  date: DateKey;
}): CreditExchange {
  const { creditCurrency, accountCurrency, date } = input;
  const amount = dec(input.amount);
  const typed = decOrNull(input.accountAmount ?? null);
  const typedRate = decOrNull(input.rate ?? null);
  const reference = input.reference ?? null;
  if (typed !== null && typed.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'Lo que salió de la cuenta debe ser mayor que cero.',
      'accountAmount',
    );
  if (creditCurrency === accountCurrency) {
    if (typed !== null && !cents(typed).eq(cents(amount)))
      throw new EngineError(
        'INVALID_INPUT',
        `La cuenta y el crédito están en ${creditCurrency}: de la cuenta sale lo mismo que pagas.`,
        'accountAmount',
      );
    const foreign = creditCurrency !== BASE_CURRENCY;
    return {
      accountAmount: null,
      rate: foreign && reference ? dec(reference.rate).toFixed(4) : null,
      rateDate: foreign && reference ? reference.date : null,
      real: false,
      suggested: false,
    };
  }
  const withBase =
    creditCurrency === BASE_CURRENCY || accountCurrency === BASE_CURRENCY;
  if (!withBase) {
    if (typed === null)
      return {
        accountAmount: null,
        rate: reference ? dec(reference.rate).toFixed(4) : null,
        rateDate: reference?.date ?? null,
        real: false,
        suggested: true,
      };
    return {
      accountAmount: moneyStr(typed),
      rate: reference ? dec(reference.rate).toFixed(4) : null,
      rateDate: reference?.date ?? null,
      real: false,
      suggested: false,
    };
  }
  if (typed !== null) {
    const rate =
      accountCurrency === BASE_CURRENCY ? typed.div(amount) : amount.div(typed);
    checkCreditRate(rate, 'accountAmount');
    return {
      accountAmount: moneyStr(typed),
      rate: rate.toFixed(4),
      rateDate: date,
      real: true,
      suggested: false,
    };
  }
  const rate = typedRate ?? (reference ? dec(reference.rate) : null);
  if (rate === null)
    return {
      accountAmount: null,
      rate: null,
      rateDate: null,
      real: false,
      suggested: true,
    };
  checkFxRate(rate, 'fxRate');
  const out = inAccount(
    accountCurrency === BASE_CURRENCY ? amount.times(rate) : amount.div(rate),
    accountCurrency,
  );
  if (out.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'Con esa tasa, lo que sale de la cuenta queda en cero.',
      'fxRate',
    );
  return {
    accountAmount: moneyStr(out),
    rate: rate.toFixed(4),
    rateDate: typedRate !== null ? date : (reference?.date ?? null),
    real: typedRate !== null,
    suggested: typedRate === null,
  };
}

function checkCreditRate(rate: Dec, field: string) {
  if (rate.lt(100) || rate.gt(100000))
    throw new EngineError(
      'RATE_OUT_OF_RANGE',
      `Con esos valores la tasa sería ${rate.toDecimalPlaces(2).toFixed(2).replace('.', ',')} pesos por unidad: revisa lo que pagaste y lo que salió de la cuenta.`,
      field,
    );
}

/** Las partes de un pago (capital, intereses, cargos y lo demás). */
export interface PaidParts {
  principal: DecLike;
  interest: DecLike;
  charges: DecLike;
  other: DecLike;
}

/**
 * El reparto de un pago en la moneda de la cuenta de donde salió: cada parte en proporción, y la suma da exactamente lo
 * que salió (los centavos del redondeo van a la parte más grande).
 */
export function partsAcross(
  parts: PaidParts,
  amount: DecLike,
  accountAmount: DecLike,
): Record<keyof PaidParts, string> {
  const keys = ['principal', 'interest', 'charges', 'other'] as const;
  const k = dec(accountAmount).div(dec(amount));
  const total = keys.reduce((s, p) => s.plus(dec(parts[p])), ZERO);
  const out = {} as Record<keyof PaidParts, Dec>;
  for (const p of keys) out[p] = cents(dec(parts[p]).times(k));
  // Solo si las partes son todo el pago (si no se sabe una parte, no se inventa).
  if (total.eq(cents(amount))) {
    const biggest = keys.reduce((a, b) => (out[b].gt(out[a]) ? b : a));
    const sum = keys.reduce((s, p) => s.plus(out[p]), ZERO);
    out[biggest] = out[biggest].plus(cents(accountAmount).minus(sum));
  }
  return {
    principal: moneyStr(out.principal),
    interest: moneyStr(out.interest),
    charges: moneyStr(out.charges),
    other: moneyStr(out.other),
  };
}

export interface FxPaid {
  /** Todo el pago y su parte a capital, en la moneda del crédito. */
  amount: DecLike;
  principal: DecLike;
  /** Los pesos que salieron de verdad (null = no salió en pesos: se valora con `rate`). */
  base: DecLike | null;
  rate: DecLike | null;
}

/**
 * La diferencia en cambio de lo abonado a capital en un pago: los pesos que costó menos los que valía ese capital
 * cuando se anotó la deuda. Positiva = el dólar subió y costó más. No es interés ni es un abono: va aparte.
 */
export function realizedFx(p: FxPaid, baseRate: DecLike): Dec | null {
  const principal = dec(p.principal);
  const amount = dec(p.amount);
  const rate = decOrNull(p.rate);
  const cost =
    p.base !== null && amount.gt(0)
      ? dec(p.base).times(principal).div(amount)
      : rate === null
        ? null
        : principal.times(rate);
  return cost === null ? null : cents(cost.minus(principal.times(baseRate)));
}

export interface CreditFxPosition {
  /** Lo que falta de capital, en la moneda del crédito, y cuántos pesos son hoy (estimado). */
  outstanding: string;
  outstandingBase: string | null;
  /** Los mismos dólares con la tasa con que se anotó la deuda. */
  outstandingAtStart: string | null;
  /** Lo que cambió en pesos lo que falta, solo por la tasa (estimado: cambia con la TRM). */
  unrealized: string | null;
  /** Lo que ya costó de más (o de menos) el capital abonado, por la tasa de cada pago. */
  realized: string | null;
  /** El capital abonado, en la moneda del crédito y en pesos con la tasa con que se anotó la deuda. */
  principal: string;
  principalBase: string | null;
  /** Los pesos de intereses, seguros y cargos: capital + esto + la diferencia en cambio = lo pagado. */
  costsBase: string | null;
  /** Lo pagado: en la moneda del crédito, en pesos y la tasa promedio. */
  paid: string;
  paidBase: string | null;
  averageRate: string | null;
  /** Pagos sin tasa: no se sabe cuántos pesos fueron. */
  withoutRate: number;
}

/**
 * Un crédito en otra moneda, visto en pesos (auditoría, sección 8): la deuda está en su moneda y solo se convierte para
 * mostrarla. Lo que cambia la tasa va aparte de los intereses y de los abonos: lo ya pagado con la tasa de cada pago (no
 * cambia más) y lo que falta con la de hoy.
 */
export function creditFxPosition(input: {
  outstanding: DecLike;
  baseRate: DecLike | null;
  currentRate: DecLike | null;
  payments: FxPaid[];
}): CreditFxPosition {
  const outstanding = cents(input.outstanding);
  const start = decOrNull(input.baseRate);
  const now = decOrNull(input.currentRate);
  let paid = ZERO;
  let known = ZERO;
  let paidBase = ZERO;
  let realized = ZERO;
  let principal = ZERO;
  let valued = ZERO;
  let withoutRate = 0;
  for (const p of input.payments) {
    paid = paid.plus(dec(p.amount));
    principal = principal.plus(dec(p.principal));
    const rate = decOrNull(p.rate);
    const base =
      p.base !== null
        ? dec(p.base)
        : rate === null
          ? null
          : cents(dec(p.amount).times(rate));
    if (base === null) {
      withoutRate++;
      continue;
    }
    known = known.plus(dec(p.amount));
    paidBase = paidBase.plus(base);
    valued = valued.plus(dec(p.principal));
    if (start) realized = realized.plus(realizedFx(p, start) ?? ZERO);
  }
  const at = (rate: Dec | null) =>
    rate === null ? null : cents(outstanding.times(rate));
  const today = at(now);
  const before = at(start);
  const principalBase = start && cents(valued.times(start));
  return {
    outstanding: moneyStr(outstanding),
    outstandingBase: today && moneyStr(today),
    outstandingAtStart: before && moneyStr(before),
    unrealized: today && before && moneyStr(today.minus(before)),
    realized: start ? moneyStr(realized) : null,
    principal: moneyStr(principal),
    principalBase: principalBase && moneyStr(principalBase),
    costsBase:
      principalBase && moneyStr(paidBase.minus(principalBase).minus(realized)),
    paid: moneyStr(paid),
    paidBase: known.gt(0) || !input.payments.length ? moneyStr(paidBase) : null,
    averageRate: known.gt(0)
      ? paidBase.div(known).toDecimalPlaces(2).toFixed(2)
      : null,
    withoutRate,
  };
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
