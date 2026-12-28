import { toDateKey } from '../common/date.utils';
import {
  addDaysKey,
  occurrencesBetween,
  type DateKey,
  type Occurrence,
  type RecurrenceRule,
} from './engine';
import { daysBetween } from './fernance.utils';

/** Cuánto hacia atrás se ofrecen las veces sin confirmar. */
export const PENDING_LOOKBACK_DAYS = 62;

export function ruleOf(r: {
  frequency: string;
  startDate: Date;
  endDate: Date | null;
  intervalCount: number;
  dayOfMonth: number | null;
  secondDay: number | null;
  month: number | null;
  weekendShift: string;
}): RecurrenceRule {
  return {
    frequency: r.frequency as RecurrenceRule['frequency'],
    startDate: toDateKey(r.startDate),
    endDate: r.endDate ? toDateKey(r.endDate) : null,
    intervalCount: r.intervalCount,
    dayOfMonth: r.dayOfMonth,
    secondDay: r.secondDay,
    month: r.month,
    weekendShift: r.weekendShift as RecurrenceRule['weekendShift'],
  };
}

/** Las veces que ya pasaron y no se han confirmado ni saltado (las más viejas primero). */
export function pendingOccurrences(
  rule: RecurrenceRule,
  done: Set<string>,
  today: DateKey,
) {
  const from = addDaysKey(today, -PENDING_LOOKBACK_DAYS);
  return occurrencesBetween(rule, from, addDaysKey(today, -1)).filter(
    (o) => !done.has(o.dueDate),
  );
}

/** Hasta cuántos días de diferencia un gasto puede ser el pago de una vez (si no cae en el mismo mes). */
export const MATCH_DAYS = 20;

/**
 * La vez de un fijo que un gasto de cierto día puede estar pagando: la que falta más cercana, del mismo mes o a pocos
 * días. null si no hay ninguna por pagar cerca.
 */
export function occurrenceFor(
  rule: RecurrenceRule,
  done: Set<string>,
  dateKey: DateKey,
): Occurrence | null {
  let best: Occurrence | null = null;
  let bestDays = Infinity;
  for (const o of occurrencesBetween(
    rule,
    addDaysKey(dateKey, -31),
    addDaysKey(dateKey, 31),
  )) {
    if (done.has(o.dueDate)) continue;
    const days = Math.abs(daysBetween(o.dueDate, dateKey));
    const sameMonth = o.dueDate.slice(0, 7) === dateKey.slice(0, 7);
    if (!sameMonth && days > MATCH_DAYS) continue;
    if (days < bestDays) {
      best = o;
      bestDays = days;
    }
  }
  return best;
}
