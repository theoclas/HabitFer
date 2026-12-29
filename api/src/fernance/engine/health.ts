import { isDateKey, type DateKey } from './dates';
import {
  cents,
  D,
  dec,
  decOrNull,
  maxDec,
  minDec,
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

/** Lo que la persona quiere cuidar. Son referencias suyas: las cambia cuando quiera. */
export interface HealthLimits extends LoadRanges {
  /** Desde qué % de los ingresos de cada mes los pagos planeados son demasiado. */
  effortPct: DecLike;
  /** El dinero libre mínimo, en % de los ingresos de cada mes. */
  minFreePct: DecLike;
  /** Cuántos meses de obligaciones quiere tener cubiertos. */
  minCoverageMonths: DecLike;
}

export const DEFAULT_HEALTH_LIMITS = {
  effortPct: 50,
  minFreePct: 10,
  minCoverageMonths: 3,
};

/** Hasta cuántos meses hacia adelante se mira la cobertura. */
export const MAX_COVERAGE_MONTHS = 12;

export function checkHealthLimits(
  x: Pick<HealthLimits, 'effortPct' | 'minFreePct' | 'minCoverageMonths'>,
): void {
  if (dec(x.effortPct).lte(0) || dec(x.effortPct).gt(100))
    throw new EngineError(
      'INVALID_INPUT',
      'El aviso de los pagos planeados va de 1 % a 100 %.',
      'effortAlertPct',
    );
  if (dec(x.minFreePct).lt(0) || dec(x.minFreePct).gt(100))
    throw new EngineError(
      'INVALID_INPUT',
      'El dinero libre mínimo va de 0 % a 100 %.',
      'minFreePct',
    );
  const months = dec(x.minCoverageMonths);
  if (months.lt(0) || months.gt(MAX_COVERAGE_MONTHS))
    throw new EngineError(
      'INVALID_INPUT',
      `Los meses cubiertos van de 0 a ${MAX_COVERAGE_MONTHS}.`,
      'minCoverageMonths',
    );
}

/** Lo de un mes, en pesos y con tu parte de las deudas compartidas. */
export interface MonthHealthInput {
  month: string;
  /** Ingresos de cada mes (salario, quincenas). */
  income: DecLike;
  /** Primas, cesantías y lo que llega de vez en cuando. */
  extraIncome: DecLike;
  /** Responsabilidades y demás gastos fijos. */
  fixed: DecLike;
  /** Gastos del día a día. */
  variable: DecLike;
  /** Responsabilidades familiares (con las deudas que ayudas a pagar). */
  family: DecLike;
  /** Lo que apartas para ahorrar: sale del dinero libre, no lo reduce. */
  savings: DecLike;
  /** Cuotas y mínimos obligatorios del mes. */
  required: DecLike;
  /** Pagos planeados de las deudas (con lo vencido de antes), sin los abonos únicos. */
  planned: DecLike;
  /** Abonos únicos del plan (con la prima, las cesantías…). */
  oneTime: DecLike;
  /** Lo que ya pagaste este mes que no es de sus cuotas: abonos, cuotas adelantadas y vencidas de antes. */
  paidApart?: DecLike;
}

export type FreeLevel = 'NEGATIVE' | 'LOW' | 'OK';
export type LimitLevel = 'OK' | 'OVER';

/**
 * La única fórmula del dinero libre: ingresos de cada mes − gastos del día a día − responsabilidades (las tuyas y las
 * de tu familia) − pagos planeados de los créditos. Lo extraordinario y el ahorro no entran.
 */
export function freeMoney(
  x: Pick<
    MonthHealthInput,
    'income' | 'variable' | 'fixed' | 'family' | 'planned'
  >,
): Dec {
  return cents(x.income)
    .minus(cents(x.variable))
    .minus(cents(x.fixed))
    .minus(cents(x.family))
    .minus(cents(x.planned));
}

/** Los indicadores de un mes. Los porcentajes son sobre los ingresos de cada mes (null si no hay). */
export function monthHealth(x: MonthHealthInput, limits: HealthLimits) {
  const income = cents(x.income);
  const [point] = loadSeries(
    [x.month],
    { [x.month]: income },
    { [x.month]: { required: x.required, planned: x.planned } },
    limits,
  );
  const free = freeMoney(x);
  const freePct = percentOf(free, income);
  const savings = cents(x.savings);
  const left = free.minus(savings);
  const savingsRate = percentOf(savings, income);
  const freeLevel: FreeLevel | null = free.lt(0)
    ? 'NEGATIVE'
    : freePct === null
      ? null
      : freePct.lt(limits.minFreePct)
        ? 'LOW'
        : 'OK';
  return {
    ...point,
    /** Endeudamiento: cuotas obligatorias ÷ ingresos de cada mes. */
    load: point.load,
    /** Esfuerzo planificado: pagos planeados ÷ ingresos de cada mes. */
    effortLevel: (point.budgeted === null
      ? null
      : dec(point.budgeted).gt(limits.effortPct)
        ? 'OVER'
        : 'OK') as LimitLevel | null,
    extraIncome: moneyStr(cents(x.extraIncome)),
    fixed: moneyStr(cents(x.fixed)),
    variable: moneyStr(cents(x.variable)),
    family: moneyStr(cents(x.family)),
    savings: moneyStr(savings),
    oneTime: moneyStr(cents(x.oneTime)),
    paidApart: moneyStr(cents(x.paidApart ?? 0)),
    freeMoney: moneyStr(free),
    /** Capacidad de ahorro: dinero libre ÷ ingresos de cada mes. */
    freePct: freePct ? freePct.toFixed(2) : null,
    freeLevel,
    savingsRate: savingsRate ? savingsRate.toFixed(2) : null,
    /** El dinero libre después de lo que apartas para ahorrar. */
    liquidity: moneyStr(left),
    /** Con lo extraordinario del mes: lo que llega y los abonos únicos que salen. */
    withExtra: moneyStr(
      left
        .plus(cents(x.extraIncome))
        .minus(cents(x.oneTime))
        .minus(cents(x.paidApart ?? 0)),
    ),
  };
}

export type MonthHealth = ReturnType<typeof monthHealth>;

export interface CoverageInput {
  /** El dinero que puedes usar hoy (sin inversiones ni cupos de tarjetas). */
  liquid: DecLike;
  /** Lo que falta pagar de este mes (y lo vencido). */
  pendingNow: DecLike;
  /** Las obligaciones de los meses que siguen, en orden. */
  months: { month: string; amount: DecLike }[];
}

/**
 * Cobertura: cuántos meses podrías pagar tus obligaciones solo con el dinero líquido, sin que entre nada. Primero se
 * paga lo que falta de este mes; después, mes por mes con lo que pide cada uno (no un promedio), así un pago único
 * pesa solo en su mes. Los meses se redondean hacia abajo, a un decimal.
 */
export function expenseCoverage(x: CoverageInput, minMonths: DecLike) {
  const liquid = maxDec(cents(x.liquid), ZERO);
  const pendingNow = cents(x.pendingNow);
  const start = liquid.minus(pendingNow);
  let left = maxDec(start, ZERO);
  let count = ZERO;
  let total = ZERO;
  let runsOut: string | null = null;
  const steps: { month: string; amount: string; covered: string }[] = [];
  const list = x.months.slice(0, MAX_COVERAGE_MONTHS);
  for (const m of list) {
    const amount = cents(m.amount);
    total = total.plus(amount);
    if (runsOut) continue;
    const covered = minDec(left, amount);
    steps.push({
      month: m.month,
      amount: moneyStr(amount),
      covered: moneyStr(covered),
    });
    left = left.minus(covered);
    if (covered.lt(amount)) {
      runsOut = m.month;
      count = count.plus(covered.div(amount));
    } else count = count.plus(1);
  }
  // Sin obligaciones anotadas no hay qué cubrir: no se inventa un número.
  const known = total.gt(0);
  const months = known ? count.toDecimalPlaces(1, D.ROUND_DOWN) : null;
  return {
    liquid: moneyStr(liquid),
    pendingNow: moneyStr(pendingNow),
    /** Lo que queda para los meses que siguen (cero si no alcanza ni para este). */
    available: moneyStr(maxDec(start, ZERO)),
    /** Lo que falta para terminar este mes. */
    shortNow: start.lt(0) ? moneyStr(start.neg()) : null,
    months: months ? months.toFixed(1) : null,
    /** Alcanza para todos los meses que se miran: son «más de N». */
    atLeast: known && runsOut === null,
    runsOut: known ? runsOut : null,
    status: (months === null
      ? null
      : start.lt(0) || (runsOut !== null && months.lt(minMonths))
        ? 'LOW'
        : 'OK') as 'LOW' | 'OK' | null,
    steps,
  };
}

export type ExpenseCoverage = ReturnType<typeof expenseCoverage>;

/** Los umbrales que se pasaron, para los avisos y la pantalla. */
export const HEALTH_FLAGS = ['LOAD', 'EFFORT', 'FREE', 'COVERAGE'] as const;
export type HealthFlag = (typeof HEALTH_FLAGS)[number];

export function healthFlags(
  m: Pick<MonthHealth, 'level' | 'effortLevel' | 'freeLevel' | 'income'>,
  coverage: Pick<ExpenseCoverage, 'status'>,
): HealthFlag[] {
  const out: HealthFlag[] = [];
  if (m.level === 'HIGH') out.push('LOAD');
  if (m.effortLevel === 'OVER') out.push('EFFORT');
  if (dec(m.income).gt(0) && m.freeLevel !== 'OK') out.push('FREE');
  if (coverage.status === 'LOW') out.push('COVERAGE');
  return out;
}

const NO_INCOME =
  'Anota tus ingresos de cada mes (tu salario o tus quincenas) para calcularlo.';
const pctText = (v: string) => `${v.replace('.', ',')} %`;

/** Cada indicador explicado con sus números: «$ 600.000 ÷ $ 3.400.000 = 17,65 %». */
export function healthTexts(m: MonthHealth) {
  const ratio = (part: string, pct: string | null) =>
    pct === null
      ? NO_INCOME
      : `${fmtMoney(part)} ÷ ${fmtMoney(m.income)} = ${pctText(pct)}`;
  return {
    load: ratio(m.required, m.load),
    effort: ratio(m.planned, m.budgeted),
    free: `${fmtMoney(m.income)} − ${fmtMoney(m.variable)} del día a día − ${fmtMoney(cents(m.fixed).plus(cents(m.family)))} de responsabilidades − ${fmtMoney(m.planned)} de créditos = ${fmtMoney(m.freeMoney)}`,
    capacity: ratio(m.freeMoney, m.freePct),
  };
}
