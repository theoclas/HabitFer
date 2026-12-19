import { isDateKey, monthOf, type DateKey } from './dates';
import {
  cents,
  dec,
  decOrNull,
  maxDec,
  moneyStr,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { monthRange } from './budget';
import { EngineError } from './errors';
import { fmtMoney } from './format';
import { occurrencesBetween, type RecurrenceRule } from './recurrence';

/**
 * Salud financiera: las cuentas de cada mes (lo que entra y sale por los fijos y las deudas), la carga financiera con
 * rangos que la persona ajusta y el uso de las tarjetas. Los rangos son solo referencias para planear: no son las
 * políticas de ningún banco.
 */

export const LOAD_LEVELS = ['LOW', 'MODERATE', 'ELEVATED', 'HIGH'] as const;
export type LoadLevel = (typeof LOAD_LEVELS)[number];

export const LOAD_LEVEL_NAMES: Record<LoadLevel, string> = {
  LOW: 'Baja',
  MODERATE: 'Moderada',
  ELEVATED: 'Elevada',
  HIGH: 'Alta',
};

/** Hasta qué % va cada nivel: menos de `low` es baja; desde `low`, moderada; desde `moderate`, elevada; más de `high`, alta. */
export interface LoadRanges {
  low: DecLike;
  moderate: DecLike;
  high: DecLike;
}

export const DEFAULT_LOAD_RANGES = { low: 20, moderate: 30, high: 40 };

export const LOAD_DISCLAIMER =
  'Los rangos son solo referencias para planear tus finanzas personales: no son las políticas de aprobación de ningún banco.';

export function checkLoadRanges(r: LoadRanges): void {
  const low = dec(r.low);
  const moderate = dec(r.moderate);
  const high = dec(r.high);
  if (low.lte(0) || high.gt(100) || !low.lt(moderate) || !moderate.lt(high))
    throw new EngineError(
      'INVALID_INPUT',
      'Los rangos van de menor a mayor, entre 0 % y 100 % (por ejemplo 20, 30 y 40).',
      'ranges',
    );
}

/** `part` como % de `whole`, con 2 decimales. Sin `whole` (cero o menos) no hay porcentaje. */
export function percentOf(part: DecLike, whole: DecLike): Dec | null {
  const w = dec(whole);
  if (w.lte(0)) return null;
  return dec(part).div(w).times(100).toDecimalPlaces(2);
}

export function loadLevel(pct: Dec | null, r: LoadRanges): LoadLevel | null {
  if (pct === null) return null;
  if (pct.lt(r.low)) return 'LOW';
  if (pct.lt(r.moderate)) return 'MODERATE';
  if (pct.lte(r.high)) return 'ELEVATED';
  return 'HIGH';
}

export type CardUseStatus = 'NO_LIMIT' | 'OK' | 'NEAR' | 'OVER';

export interface CardUseInput {
  key: string;
  name: string;
  /** Lo que se debe, en pesos (cero o más). */
  owed: DecLike;
  /** El cupo, en pesos. null = no se sabe. */
  limit: DecLike | null;
}

export interface CardUse {
  key: string;
  name: string;
  owed: string;
  limit: string | null;
  /** Lo que queda del cupo (cero si se pasó). */
  available: string | null;
  /** Lo que se pasó del cupo. */
  over: string | null;
  pct: string | null;
  status: CardUseStatus;
}

function cardStatus(pct: Dec | null, alert: Dec): CardUseStatus {
  if (pct === null) return 'NO_LIMIT';
  if (pct.gt(100)) return 'OVER';
  if (pct.gte(alert)) return 'NEAR';
  return 'OK';
}

/** Uso del cupo de cada tarjeta y de todas juntas (solo las que tienen cupo). */
export function cardUsage(cards: CardUseInput[], alertPct: DecLike) {
  const alert = dec(alertPct);
  if (alert.lte(0) || alert.gt(100))
    throw new EngineError(
      'INVALID_INPUT',
      'El aviso de las tarjetas va de 1 % a 100 %.',
      'cardAlertPct',
    );
  let owed = ZERO;
  let limit = ZERO;
  const out: CardUse[] = cards.map((c) => {
    const o = maxDec(cents(c.owed), ZERO);
    const l = decOrNull(c.limit);
    const lim = l !== null && l.gt(0) ? cents(l) : null;
    if (lim) {
      owed = owed.plus(o);
      limit = limit.plus(lim);
    }
    const pct = lim ? percentOf(o, lim) : null;
    return {
      key: c.key,
      name: c.name,
      owed: moneyStr(o),
      limit: lim ? moneyStr(lim) : null,
      available: lim ? moneyStr(maxDec(lim.minus(o), ZERO)) : null,
      over: lim && o.gt(lim) ? moneyStr(o.minus(lim)) : null,
      pct: pct ? pct.toFixed(2) : null,
      status: cardStatus(pct, alert),
    };
  });
  const pct = limit.gt(0) ? percentOf(owed, limit) : null;
  return {
    cards: out,
    total: {
      owed: moneyStr(owed),
      limit: limit.gt(0) ? moneyStr(limit) : null,
      available: limit.gt(0) ? moneyStr(maxDec(limit.minus(owed), ZERO)) : null,
      pct: pct ? pct.toFixed(2) : null,
      status: cardStatus(pct, alert),
    },
    near: out.filter((c) => c.status === 'NEAR').length,
    over: out.filter((c) => c.status === 'OVER').length,
    withoutLimit: out.filter(
      (c) => c.status === 'NO_LIMIT' && dec(c.owed).gt(0),
    ).length,
  };
}

export const HEALTH_FLOW_KINDS = [
  'INCOME',
  'EXTRA_INCOME',
  'FIXED',
  'FAMILY',
  'SAVINGS',
] as const;
export type HealthFlowKind = (typeof HEALTH_FLOW_KINDS)[number];

export interface HealthFlow {
  kind: HealthFlowKind;
  /** Valor de cada vez, en pesos. */
  amount: DecLike;
  rule?: RecurrenceRule | null;
  /** O fechas dadas. */
  dates?: DateKey[];
  /** Las fechas que se saltan (veces saltadas de un fijo). */
  skip?: DateKey[];
}

export type MonthFlows = Record<HealthFlowKind, string>;

/** Lo de cada mes por tipo: cuántas veces cae cada fijo en ese mes por su valor. */
export function flowsByMonth(
  flows: HealthFlow[],
  months: string[],
): Record<string, MonthFlows> {
  const out: Record<string, MonthFlows> = {};
  for (const month of months) {
    const { from, to } = monthRange(month);
    const acc = Object.fromEntries(
      HEALTH_FLOW_KINDS.map((k) => [k, ZERO]),
    ) as Record<HealthFlowKind, Dec>;
    for (const f of flows) {
      const skip = new Set(f.skip ?? []);
      const times = f.rule
        ? occurrencesBetween(f.rule, from, to).filter(
            (o) => !skip.has(o.dueDate),
          ).length
        : (f.dates ?? []).filter((d) => isDateKey(d) && d >= from && d <= to)
            .length;
      if (times) acc[f.kind] = acc[f.kind].plus(cents(f.amount).times(times));
    }
    out[month] = Object.fromEntries(
      HEALTH_FLOW_KINDS.map((k) => [k, moneyStr(acc[k])]),
    ) as MonthFlows;
  }
  return out;
}

export interface DebtMonthRow {
  date: DateKey;
  /** Lo que pide el contrato (cuota o mínimo), en pesos. */
  required: DecLike;
  /** Lo que se paga según el plan, en pesos. */
  payment: DecLike;
  /** Deuda de alguien a quien ayudas (responsabilidad familiar). */
  family?: boolean;
}

/** Lo que piden y lo que se les paga a las deudas cada mes (lo de la familia, aparte). */
export function debtByMonth(rows: DebtMonthRow[], months: string[]) {
  const out: Record<
    string,
    { required: string; planned: string; family: string }
  > = {};
  for (const month of months) {
    let required = ZERO;
    let planned = ZERO;
    let family = ZERO;
    for (const r of rows) {
      if (!isDateKey(r.date) || monthOf(r.date) !== month) continue;
      if (r.family) {
        family = family.plus(cents(r.payment));
        continue;
      }
      required = required.plus(cents(r.required));
      planned = planned.plus(cents(r.payment));
    }
    out[month] = {
      required: moneyStr(required),
      planned: moneyStr(planned),
      family: moneyStr(family),
    };
  }
  return out;
}

export interface LoadPoint {
  month: string;
  income: string;
  required: string;
  planned: string;
  /** Carga financiera: cuotas obligatorias ÷ ingresos recurrentes × 100. */
  load: string | null;
  /** Carga presupuestada: pagos planeados ÷ ingresos recurrentes × 100. */
  budgeted: string | null;
  level: LoadLevel | null;
}

/** La carga de cada mes con su nivel. */
export function loadSeries(
  months: string[],
  income: Record<string, DecLike>,
  debt: Record<string, { required: DecLike; planned: DecLike }>,
  ranges: LoadRanges,
): LoadPoint[] {
  return months.map((m) => {
    const inc = dec(income[m] ?? 0);
    const req = dec(debt[m]?.required ?? 0);
    const plan = dec(debt[m]?.planned ?? 0);
    const load = percentOf(req, inc);
    const budgeted = percentOf(plan, inc);
    return {
      month: m,
      income: moneyStr(inc),
      required: moneyStr(req),
      planned: moneyStr(plan),
      load: load ? load.toFixed(2) : null,
      budgeted: budgeted ? budgeted.toFixed(2) : null,
      level: loadLevel(load, ranges),
    };
  });
}

/** El primer mes en que la carga queda en `target` % o menos (para la meta «bajar la carga»). */
export function firstMonthAtLoad(
  series: LoadPoint[],
  target: DecLike,
): string | null {
  const t = dec(target);
  const hit = series.find((p) => p.load !== null && dec(p.load).lte(t));
  return hit ? hit.month : null;
}

/** La explicación de la carga con números: «$ 600.000 ÷ $ 3.400.000 = 17,65 %». */
export function loadText(
  required: DecLike,
  income: DecLike,
  pct: Dec | null,
): string {
  if (pct === null)
    return 'Anota tus ingresos fijos (tu salario o tus quincenas) para calcular tu carga financiera.';
  return `${fmtMoney(cents(required))} ÷ ${fmtMoney(cents(income))} = ${pct.toFixed(2).replace('.', ',')} %`;
}
