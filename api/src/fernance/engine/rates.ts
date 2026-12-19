import {
  D,
  dec,
  HUNDRED,
  ONE,
  rateStr,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError } from './errors';
import { fmtEA, fmtEM, fmtPercent } from './format';

/** Cómo viene escrita la tasa: efectiva anual, efectiva mensual (M.V.) o nominal anual con N capitalizaciones. */
export const RATE_KINDS = ['EA', 'EM', 'NOMINAL'] as const;
export type RateKind = (typeof RATE_KINDS)[number];

/** Vencida (lo normal) o anticipada (los intereses se cobran al empezar el periodo). */
export const RATE_TIMINGS = ['VENCIDA', 'ANTICIPADA'] as const;
export type RateTiming = (typeof RATE_TIMINGS)[number];

/** Capitalizaciones al año de una tasa nominal: mensual, bimestral, trimestral, semestral, anual. */
export const NOMINAL_COMPOUNDINGS = [12, 6, 4, 2, 1] as const;

/** Periodicidad de las cuotas, en meses: mensual, bimestral, trimestral, semestral, anual. */
export const PERIOD_MONTHS = [1, 2, 3, 6, 12] as const;

/** Lo más alto que se acepta: 1.000 % E.A. (más que eso es casi seguro un error al escribir). */
const MAX_EA = new D(10);

export interface RateSpec {
  /** La tasa en porcentaje, como la escribió la persona: 29.25 es 29,25 %. */
  percent: DecLike;
  kind: RateKind;
  /** Solo para NOMINAL: 12 = N.M.V., 4 = N.T.V., etc. */
  compoundingPerYear?: number | null;
  timing?: RateTiming | null;
}

/** Una tasa ya normalizada (todo en fracciones: 0.2925 = 29,25 %). */
export interface Rate {
  spec: {
    percent: Dec;
    kind: RateKind;
    compoundingPerYear: number | null;
    timing: RateTiming;
  };
  ea: Dec;
  em: Dec;
  /** Nominal mes vencido equivalente (N.M.V.) = E.M. × 12. */
  nominalMonthly: Dec;
  daily365: Dec;
  daily360: Dec;
}

function vencida(periodic: Dec, timing: RateTiming): Dec {
  if (timing === 'VENCIDA') return periodic;
  if (periodic.gte(ONE))
    throw new EngineError(
      'RATE_OUT_OF_RANGE',
      'Una tasa anticipada no puede ser del 100 % o más por periodo.',
      'rate',
    );
  return periodic.div(ONE.minus(periodic));
}

export function normalizeRate(spec: RateSpec): Rate {
  let percent: Dec;
  try {
    percent = dec(spec.percent);
  } catch {
    throw new EngineError('INVALID_INPUT', 'La tasa debe ser un número.', 'rate');
  }
  if (!percent.isFinite() || percent.isNegative())
    throw new EngineError(
      'RATE_OUT_OF_RANGE',
      'La tasa no puede ser negativa.',
      'rate',
    );
  const timing: RateTiming = spec.timing ?? 'VENCIDA';
  const value = percent.div(HUNDRED);
  let ea: Dec;
  let em: Dec | null = null;
  let compounding: number | null = null;
  switch (spec.kind) {
    case 'EA':
      ea = vencida(value, timing);
      break;
    case 'EM':
      em = vencida(value, timing);
      ea = ONE.plus(em).pow(12).minus(ONE);
      break;
    case 'NOMINAL': {
      compounding = spec.compoundingPerYear ?? 12;
      if (
        !(NOMINAL_COMPOUNDINGS as readonly number[]).includes(compounding)
      )
        throw new EngineError(
          'INVALID_INPUT',
          'La capitalización de una tasa nominal debe ser mensual, bimestral, trimestral, semestral o anual.',
          'rate',
        );
      const periodic = vencida(value.div(compounding), timing);
      ea = ONE.plus(periodic).pow(compounding).minus(ONE);
      if (compounding === 12) em = periodic;
      break;
    }
    default:
      throw new EngineError(
        'INVALID_INPUT',
        'El tipo de tasa no es válido (E.A., E.M. o nominal).',
        'rate',
      );
  }
  if (ea.gt(MAX_EA))
    throw new EngineError(
      'RATE_OUT_OF_RANGE',
      'La tasa es demasiado alta (más de 1.000 % E.A.). Revisa cómo la escribiste.',
      'rate',
    );
  const monthly = em ?? ONE.plus(ea).pow(new D(1).div(12)).minus(ONE);
  return {
    spec: { percent, kind: spec.kind, compoundingPerYear: compounding, timing },
    ea,
    em: monthly,
    nominalMonthly: monthly.times(12),
    daily365: ONE.plus(ea).pow(new D(1).div(365)).minus(ONE),
    daily360: ONE.plus(ea).pow(new D(1).div(360)).minus(ONE),
  };
}

/** Tasa efectiva de un periodo de `periodMonths` meses: (1 + E.A.)^(p/12) − 1. Nunca E.A./12. */
export function periodicRate(rate: Rate, periodMonths: number): Dec {
  if (periodMonths === 1) return rate.em;
  if (periodMonths === 12) return rate.ea;
  return ONE.plus(rate.ea)
    .pow(new D(periodMonths).div(12))
    .minus(ONE);
}

/** Una tasa a partir de la efectiva de un periodo (por ejemplo, la implícita que sale de la cuota). */
export function rateFromPeriodic(periodic: Dec, periodMonths: number): Rate {
  if (periodMonths === 1)
    return normalizeRate({ percent: periodic.times(HUNDRED), kind: 'EM' });
  const ea = ONE.plus(periodic)
    .pow(new D(12).div(periodMonths))
    .minus(ONE);
  return normalizeRate({ percent: ea.times(HUNDRED), kind: 'EA' });
}

export function isZeroRate(rate: Rate | null | undefined): boolean {
  return !rate || rate.ea.isZero();
}

/** La tasa lista para la API: fracciones con 16 decimales y textos en formato colombiano. */
export function rateOut(rate: Rate, periodMonths = 1) {
  const periodic = periodicRate(rate, periodMonths);
  return {
    ea: rateStr(rate.ea),
    em: rateStr(rate.em),
    periodic: rateStr(periodic),
    nominalMonthly: rateStr(rate.nominalMonthly),
    daily365: rateStr(rate.daily365),
    daily360: rateStr(rate.daily360),
    input: {
      percent: rate.spec.percent.toString(),
      kind: rate.spec.kind,
      compoundingPerYear: rate.spec.compoundingPerYear,
      timing: rate.spec.timing,
    },
    labels: {
      ea: fmtEA(rate.ea),
      em: fmtEM(rate.em),
      emPrecise: fmtEM(rate.em, 4),
      nominalMonthly: `${fmtPercent(rate.nominalMonthly)} N.M.V.`,
      daily: `${fmtPercent(rate.daily365, 4)} diaria (365 días)`,
    },
  };
}

export type RateOut = ReturnType<typeof rateOut>;
