import { quincenaKey } from './cashflow';
import {
  addDaysKey,
  daysBetween,
  daysInMonth,
  isDateKey,
  monthOf,
  type DateKey,
} from './dates';
import { cents, dec, moneyStr, ZERO, type Dec, type DecLike } from './decimal';
import { EngineError } from './errors';
import { weekdayOf } from './recurrence';

/**
 * La proyección de la plata: desde hoy hasta 36 meses, día por día, con lo que entra y sale separado en líneas
 * (ingresos, extraordinarios, fijos, variables estimados, cuotas mínimas, pagos adicionales, ahorro, familia), el
 * dinero disponible y lo que se sigue debiendo. Se agrupa por día, semana, quincena, mes o año, y avisa el día en que
 * el saldo queda en rojo aunque el periodo termine en positivo.
 *
 * Los gastos variables se reparten por día: cada mes suma exacto lo de un mes. Lo proyectado nunca toca el saldo real.
 */

export const PROJECTION_LINES = [
  'INCOME',
  'EXTRA_INCOME',
  'OTHER_IN',
  'FIXED',
  'VARIABLE',
  'MIN_PAYMENT',
  'EXTRA_PAYMENT',
  'SAVINGS',
  'FAMILY',
  'OTHER_OUT',
] as const;
export type ProjectionLine = (typeof PROJECTION_LINES)[number];

export const PROJECTION_VIEWS = [
  'DAY',
  'WEEK',
  'QUINCENA',
  'MONTH',
  'YEAR',
] as const;
export type ProjectionView = (typeof PROJECTION_VIEWS)[number];

export const MAX_PROJECTION_MONTHS = 36;
/** 36 meses y unos días. */
export const MAX_PROJECTION_DAYS = 1100;
/** Día por día se ve hasta 3 meses largos. */
export const MAX_DAY_VIEW_DAYS = 93;

export interface ProjectionEvent {
  date: DateKey;
  /** Con signo: positivo entra, negativo sale. */
  amount: DecLike;
  line: ProjectionLine;
  label: string;
  estimated?: boolean;
  ref?: string;
}

export interface ProjectionItem {
  date: DateKey;
  label: string;
  amount: string;
  line: ProjectionLine;
  estimated: boolean;
  ref?: string;
}

export interface ProjectionPeriod {
  key: string;
  from: DateKey;
  to: DateKey;
  opening: string;
  /** Lo de cada línea en el periodo, en positivo (lo que entra o lo que sale). */
  lines: Record<ProjectionLine, string>;
  income: string;
  expense: string;
  net: string;
  /** El dinero disponible al terminar el periodo. */
  closing: string;
  lowest: string;
  lowestDate: DateKey;
  /** Días que terminan en rojo. */
  redDays: number;
  /** Termina en positivo pero algún día queda en rojo. */
  hiddenRed: boolean;
  /** Lo que se debe al final del periodo (si se sabe). */
  debt: string | null;
  /** Lo más grande del periodo (sin los variables de cada día), hasta 8. */
  top: ProjectionItem[];
}

export interface Projection {
  from: DateKey;
  to: DateKey;
  view: ProjectionView;
  opening: string;
  closing: string;
  income: string;
  expense: string;
  lines: Record<ProjectionLine, string>;
  periods: ProjectionPeriod[];
  lowest: { date: DateKey; balance: string };
  firstRedDay: DateKey | null;
  redDays: number;
  /** Tramos seguidos en rojo (los primeros 12). */
  redStretches: {
    from: DateKey;
    to: DateKey;
    lowest: string;
    lowestDate: DateKey;
  }[];
  endDebt: string | null;
  variableMonthly: string;
}

const LINE_SIGN: Record<ProjectionLine, 1 | -1> = {
  INCOME: 1,
  EXTRA_INCOME: 1,
  OTHER_IN: 1,
  FIXED: -1,
  VARIABLE: -1,
  MIN_PAYMENT: -1,
  EXTRA_PAYMENT: -1,
  SAVINGS: -1,
  FAMILY: -1,
  OTHER_OUT: -1,
};

/** De qué periodo es un día: el mismo día, el lunes de su semana, su quincena, su mes o su año. */
export function periodKey(date: DateKey, view: ProjectionView): string {
  if (view === 'DAY') return date;
  if (view === 'WEEK') return addDaysKey(date, -((weekdayOf(date) + 6) % 7));
  if (view === 'QUINCENA') return quincenaKey(date);
  if (view === 'MONTH') return monthOf(date);
  return date.slice(0, 4);
}

/** Lo de un día de los gastos variables: su parte del mes, sin perder centavos (cada mes suma exacto). */
export function variableShare(monthly: DecLike, date: DateKey): Dec {
  const m = dec(monthly);
  const dim = daysInMonth(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
  );
  const d = Number(date.slice(8, 10));
  return cents(m.times(d).div(dim)).minus(cents(m.times(d - 1).div(dim)));
}

const emptyLines = (): Record<ProjectionLine, Dec> =>
  Object.fromEntries(PROJECTION_LINES.map((l) => [l, ZERO])) as Record<
    ProjectionLine,
    Dec
  >;
const linesOut = (l: Record<ProjectionLine, Dec>) =>
  Object.fromEntries(
    PROJECTION_LINES.map((k) => [k, moneyStr(l[k])]),
  ) as Record<ProjectionLine, string>;

export function buildProjection(input: {
  from: DateKey;
  to: DateKey;
  /** Saldo al empezar el día `from`. */
  opening: DecLike;
  events: ProjectionEvent[];
  /** Gastos variables de un mes (se reparten por día). */
  variableMonthly?: DecLike | null;
  /** Lo que se debe al empezar y cómo queda después de cada pago. */
  debt?: {
    start: DecLike;
    points: { date: DateKey; balance: DecLike }[];
  } | null;
  view: ProjectionView;
}): Projection {
  const { from, to, view } = input;
  if (!isDateKey(from) || !isDateKey(to))
    throw new EngineError('INVALID_DATE', 'Las fechas no son válidas.', 'from');
  if (to < from)
    throw new EngineError('DATE_ORDER', '«Hasta» es antes de «desde».', 'to');
  const span = daysBetween(from, to) + 1;
  if (span > MAX_PROJECTION_DAYS)
    throw new EngineError(
      'INVALID_INPUT',
      'La proyección llega hasta 36 meses.',
      'to',
    );
  if (!PROJECTION_VIEWS.includes(view))
    throw new EngineError('INVALID_INPUT', 'La vista no es válida.', 'view');
  if (view === 'DAY' && span > MAX_DAY_VIEW_DAYS)
    throw new EngineError(
      'INVALID_INPUT',
      'Día por día se ve hasta 3 meses: elige semana, quincena, mes o año.',
      'view',
    );
  const variable = cents(input.variableMonthly ?? 0);
  if (variable.lt(0))
    throw new EngineError(
      'INVALID_INPUT',
      'Los gastos variables no pueden ser negativos.',
      'variableMonthly',
    );

  const byDay = new Map<DateKey, ProjectionEvent[]>();
  for (const e of input.events) {
    if (!isDateKey(e.date) || e.date < from || e.date > to) continue;
    if (!PROJECTION_LINES.includes(e.line))
      throw new EngineError(
        'INVALID_INPUT',
        'Una línea de la proyección no es válida.',
        'events',
      );
    const list = byDay.get(e.date) ?? [];
    list.push(e);
    byDay.set(e.date, list);
  }
  const debtPoints = (input.debt?.points ?? [])
    .filter((p) => isDateKey(p.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  let debtNow: Dec | null = input.debt ? cents(input.debt.start) : null;
  let debtPtr = 0;

  interface Acc {
    key: string;
    from: DateKey;
    to: DateKey;
    opening: Dec;
    lines: Record<ProjectionLine, Dec>;
    income: Dec;
    expense: Dec;
    closing: Dec;
    lowest: Dec;
    lowestDate: DateKey;
    redDays: number;
    debt: Dec | null;
    items: ProjectionItem[];
  }
  const periods: Acc[] = [];
  const total = emptyLines();
  let balance = cents(input.opening);
  let income = ZERO;
  let expense = ZERO;
  let lowest = { date: from, balance };
  let firstRedDay: DateKey | null = null;
  let redDays = 0;
  const stretches: {
    from: DateKey;
    to: DateKey;
    lowest: Dec;
    lowestDate: DateKey;
  }[] = [];
  let open: (typeof stretches)[number] | null = null;

  for (let date = from; date <= to; date = addDaysKey(date, 1)) {
    const key = periodKey(date, view);
    let p = periods.at(-1);
    if (!p || p.key !== key) {
      p = {
        key,
        from: date,
        to: date,
        opening: balance,
        lines: emptyLines(),
        income: ZERO,
        expense: ZERO,
        closing: balance,
        lowest: balance,
        lowestDate: date,
        redDays: 0,
        debt: debtNow,
        items: [],
      };
      periods.push(p);
    }
    const events = byDay.get(date) ?? [];
    let dayIn = ZERO;
    let dayOut = ZERO;
    for (const e of events) {
      const v = cents(e.amount);
      if (v.isZero()) continue;
      // La línea dice qué es; el signo manda: una devolución en un gasto entra como «otros ingresos».
      const line: ProjectionLine =
        Math.sign(v.toNumber()) === LINE_SIGN[e.line]
          ? e.line
          : v.gt(0)
            ? 'OTHER_IN'
            : 'OTHER_OUT';
      if (v.gt(0)) dayIn = dayIn.plus(v);
      else dayOut = dayOut.plus(v.neg());
      p.lines[line] = p.lines[line].plus(v.abs());
      total[line] = total[line].plus(v.abs());
      p.items.push({
        date,
        label: e.label,
        amount: moneyStr(v),
        line,
        estimated: Boolean(e.estimated),
        ...(e.ref ? { ref: e.ref } : {}),
      });
    }
    if (variable.gt(0)) {
      const share = variableShare(variable, date);
      dayOut = dayOut.plus(share);
      p.lines.VARIABLE = p.lines.VARIABLE.plus(share);
      total.VARIABLE = total.VARIABLE.plus(share);
    }
    balance = balance.plus(dayIn).minus(dayOut);
    income = income.plus(dayIn);
    expense = expense.plus(dayOut);
    p.income = p.income.plus(dayIn);
    p.expense = p.expense.plus(dayOut);
    p.to = date;
    p.closing = balance;
    if (balance.lt(p.lowest)) {
      p.lowest = balance;
      p.lowestDate = date;
    }
    if (balance.lt(lowest.balance)) lowest = { date, balance };
    while (debtPtr < debtPoints.length && debtPoints[debtPtr].date <= date) {
      debtNow = cents(debtPoints[debtPtr].balance);
      debtPtr++;
    }
    p.debt = debtNow;
    if (balance.lt(0)) {
      redDays++;
      p.redDays++;
      firstRedDay = firstRedDay ?? date;
      if (open && addDaysKey(open.to, 1) === date) {
        open.to = date;
        if (balance.lt(open.lowest)) {
          open.lowest = balance;
          open.lowestDate = date;
        }
      } else {
        open = { from: date, to: date, lowest: balance, lowestDate: date };
        stretches.push(open);
      }
    }
  }

  return {
    from,
    to,
    view,
    opening: moneyStr(cents(input.opening)),
    closing: moneyStr(balance),
    income: moneyStr(income),
    expense: moneyStr(expense),
    lines: linesOut(total),
    periods: periods.map((p) => ({
      key: p.key,
      from: p.from,
      to: p.to,
      opening: moneyStr(p.opening),
      lines: linesOut(p.lines),
      income: moneyStr(p.income),
      expense: moneyStr(p.expense),
      net: moneyStr(p.income.minus(p.expense)),
      closing: moneyStr(p.closing),
      lowest: moneyStr(p.lowest),
      lowestDate: p.lowestDate,
      redDays: p.redDays,
      hiddenRed: p.lowest.lt(0) && p.closing.gte(0),
      debt: p.debt === null ? null : moneyStr(p.debt),
      top: [...p.items]
        .sort((a, b) => dec(b.amount).abs().comparedTo(dec(a.amount).abs()))
        .slice(0, 8),
    })),
    lowest: { date: lowest.date, balance: moneyStr(lowest.balance) },
    firstRedDay,
    redDays,
    redStretches: stretches.slice(0, 12).map((s) => ({
      from: s.from,
      to: s.to,
      lowest: moneyStr(s.lowest),
      lowestDate: s.lowestDate,
    })),
    endDebt: debtNow === null ? null : moneyStr(debtNow),
    variableMonthly: moneyStr(variable),
  };
}
