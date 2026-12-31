import { addDaysKey, daysInMonth, isDateKey, type DateKey } from './dates';
import { EngineError } from './errors';

/**
 * Las fechas de lo que se repite: la quincena, el arriendo, la prima de junio… Cada vez tiene una fecha «que le
 * toca» (la llave, con la que se confirma) y la fecha real, que se corre si cae en fin de semana y así se pidió.
 */

export const RECURRENCES = [
  'ONCE',
  'WEEKLY',
  'BIWEEKLY',
  'SEMIMONTHLY',
  'MONTHLY',
  'YEARLY',
  /** Cada cierto número de días contados desde el inicio (lo que dura un bulto de comida). */
  'DAYS',
] as const;
export type Recurrence = (typeof RECURRENCES)[number];

export const WEEKEND_SHIFTS = ['NONE', 'BEFORE', 'AFTER'] as const;
export type WeekendShift = (typeof WEEKEND_SHIFTS)[number];

export interface RecurrenceRule {
  frequency: Recurrence;
  startDate: DateKey;
  /** Hasta (incluida), por la fecha que le toca. */
  endDate?: DateKey | null;
  /** MONTHLY: cada cuántos meses; YEARLY: cada cuántos años; DAYS: cada cuántos días. 1 por defecto. */
  intervalCount?: number | null;
  /** Día del mes (31 = el último). Por defecto, el de `startDate`. En la quincena, el primero de los dos. */
  dayOfMonth?: number | null;
  /** La quincena: el segundo día (por defecto 30, o el último si el mes es más corto). */
  secondDay?: number | null;
  /** YEARLY: el mes (1 a 12). Por defecto, el de `startDate`. */
  month?: number | null;
  weekendShift?: WeekendShift | null;
}

export interface Occurrence {
  /** La fecha que le toca (sin correr): es la llave de cada vez. */
  dueDate: DateKey;
  /** La fecha real: la misma, o el viernes antes o el lunes después si cae en fin de semana. */
  date: DateKey;
}

/** Hasta cuánto va «cada cuánto»: 24 meses o años, o 365 días. */
export function maxInterval(frequency: Recurrence): number {
  return frequency === 'DAYS' ? 365 : 24;
}

/** Lo máximo que se genera de una vez (un fijo semanal en 10 años son unas 520). */
const MAX_OCCURRENCES = 2000;

function parts(key: DateKey): [number, number, number] {
  return [
    Number(key.slice(0, 4)),
    Number(key.slice(5, 7)),
    Number(key.slice(8, 10)),
  ];
}

function makeKey(y: number, m: number, d: number): DateKey {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** El día `day` del mes (1 a 12), o el último si el mes es más corto (31 = siempre el último). */
export function dayInMonth(year: number, month: number, day: number): DateKey {
  return makeKey(year, month, Math.min(day, daysInMonth(year, month - 1)));
}

/** 0 = domingo … 6 = sábado. */
export function weekdayOf(key: DateKey): number {
  const [y, m, d] = parts(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Corre un sábado o un domingo al viernes antes o al lunes después. */
export function shiftWeekend(
  key: DateKey,
  shift: WeekendShift | null | undefined,
): DateKey {
  if (!shift || shift === 'NONE') return key;
  const wd = weekdayOf(key);
  if (wd !== 0 && wd !== 6) return key;
  if (shift === 'BEFORE') return addDaysKey(key, wd === 6 ? -1 : -2);
  return addDaysKey(key, wd === 6 ? 2 : 1);
}

function checkRule(rule: RecurrenceRule) {
  if (!RECURRENCES.includes(rule.frequency))
    throw new EngineError(
      'INVALID_INPUT',
      'La frecuencia no es válida.',
      'frequency',
    );
  if (!isDateKey(rule.startDate))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha de inicio no es válida.',
      'startDate',
    );
  if (rule.endDate && !isDateKey(rule.endDate))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha final no es válida.',
      'endDate',
    );
  if (rule.endDate && rule.endDate < rule.startDate)
    throw new EngineError(
      'DATE_ORDER',
      'La fecha final es antes de la de inicio.',
      'endDate',
    );
  for (const [v, field] of [
    [rule.dayOfMonth, 'dayOfMonth'],
    [rule.secondDay, 'secondDay'],
  ] as const)
    if (
      v !== null &&
      v !== undefined &&
      (!Number.isInteger(v) || v < 1 || v > 31)
    )
      throw new EngineError(
        'INVALID_INPUT',
        'El día del mes va de 1 a 31.',
        field,
      );
  if (
    rule.month !== null &&
    rule.month !== undefined &&
    (!Number.isInteger(rule.month) || rule.month < 1 || rule.month > 12)
  )
    throw new EngineError('INVALID_INPUT', 'El mes va de 1 a 12.', 'month');
  const n = rule.intervalCount ?? 1;
  const max = maxInterval(rule.frequency);
  if (!Number.isInteger(n) || n < 1 || n > max)
    throw new EngineError(
      'INVALID_INPUT',
      rule.frequency === 'DAYS'
        ? `El número de días va de 1 a ${max}.`
        : `Cada cuánto se repite va de 1 a ${max}.`,
      'intervalCount',
    );
}

/**
 * Las fechas que le tocan (sin correr) desde el inicio, en orden, hasta `untilDue` (incluida).
 * Nunca hay una antes de `startDate` ni después de `endDate`.
 */
function* nominalDates(
  rule: RecurrenceRule,
  untilDue: DateKey,
): Generator<DateKey> {
  const start = rule.startDate;
  const end = rule.endDate && rule.endDate < untilDue ? rule.endDate : untilDue;
  if (start > end) return;
  const [sy, sm, sd] = parts(start);
  const every = rule.intervalCount ?? 1;
  switch (rule.frequency) {
    case 'ONCE':
      yield start;
      return;
    case 'WEEKLY':
    case 'BIWEEKLY': {
      const step = rule.frequency === 'WEEKLY' ? 7 : 14;
      for (let k = 0; k < MAX_OCCURRENCES; k++) {
        const key = addDaysKey(start, k * step);
        if (key > end) return;
        yield key;
      }
      return;
    }
    case 'DAYS':
      for (let key = start; key <= end; key = addDaysKey(key, every)) yield key;
      return;
    case 'SEMIMONTHLY': {
      const d1 = rule.dayOfMonth ?? 15;
      const d2 = rule.secondDay ?? 30;
      const [a, b] = d1 <= d2 ? [d1, d2] : [d2, d1];
      for (let k = 0; k < MAX_OCCURRENCES; k++) {
        const total = sy * 12 + (sm - 1) + k;
        const y = Math.floor(total / 12);
        const m = total - y * 12 + 1;
        const first = dayInMonth(y, m, a);
        const second = dayInMonth(y, m, b);
        if (first > end) return;
        if (first >= start) yield first;
        if (second > end) return;
        if (second >= start && second !== first) yield second;
      }
      return;
    }
    case 'MONTHLY': {
      const day = rule.dayOfMonth ?? sd;
      for (let k = 0; k < MAX_OCCURRENCES; k++) {
        const total = sy * 12 + (sm - 1) + k * every;
        const y = Math.floor(total / 12);
        const m = total - y * 12 + 1;
        const key = dayInMonth(y, m, day);
        if (key > end) return;
        if (key >= start) yield key;
      }
      return;
    }
    case 'YEARLY': {
      const month = rule.month ?? sm;
      const day = rule.dayOfMonth ?? sd;
      for (let k = 0; k < MAX_OCCURRENCES; k++) {
        const key = dayInMonth(sy + k * every, month, day);
        if (key > end) return;
        if (key >= start) yield key;
      }
      return;
    }
  }
}

/**
 * Las veces de un fijo cuya fecha real cae entre `from` y `to` (incluidas), en orden.
 * Un fin de semana corre la fecha a lo sumo dos días, así que se mira un poco antes y un poco después.
 */
export function occurrencesBetween(
  rule: RecurrenceRule,
  from: DateKey,
  to: DateKey,
): Occurrence[] {
  checkRule(rule);
  if (to < from) return [];
  const out: Occurrence[] = [];
  const lookFrom = addDaysKey(from, -3);
  for (const due of nominalDates(rule, addDaysKey(to, 3))) {
    if (due < lookFrom) continue;
    const date = shiftWeekend(due, rule.weekendShift);
    if (date >= from && date <= to) out.push({ dueDate: due, date });
    if (out.length >= MAX_OCCURRENCES) break;
  }
  return out;
}

/** ¿Le toca esa fecha (sin correr) a este fijo? Sirve para validar una confirmación. */
export function isOccurrenceDue(
  rule: RecurrenceRule,
  dueDate: DateKey,
): boolean {
  checkRule(rule);
  if (!isDateKey(dueDate) || dueDate < rule.startDate) return false;
  for (const due of nominalDates(rule, dueDate))
    if (due === dueDate) return true;
  return false;
}

/** La siguiente vez (fecha real) desde `from`, o null si ya no hay más. */
export function nextOccurrence(
  rule: RecurrenceRule,
  from: DateKey,
  horizonDays = 800,
): Occurrence | null {
  return (
    occurrencesBetween(rule, from, addDaysKey(from, horizonDays))[0] ?? null
  );
}

/**
 * Cuánto pesa un fijo en un mes típico: cuántas veces cae en promedio por mes (la quincena 2, lo semanal unas 4,33,
 * la prima de junio 1/12). Sirve para el presupuesto del mes; lo exacto lo da el calendario.
 */
export function timesPerMonth(
  rule: Pick<RecurrenceRule, 'frequency' | 'intervalCount'>,
): number {
  const every = rule.intervalCount ?? 1;
  switch (rule.frequency) {
    case 'ONCE':
      return 0;
    case 'WEEKLY':
      return 52 / 12;
    case 'BIWEEKLY':
      return 26 / 12;
    case 'SEMIMONTHLY':
      return 2;
    case 'MONTHLY':
      return 1 / every;
    case 'YEARLY':
      return 1 / (12 * every);
    case 'DAYS':
      return 365 / 12 / every;
  }
}
