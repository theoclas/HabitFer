import { addDaysKey, dayOfKey, type DateKey } from './dates';
import { occurrencesBetween, type RecurrenceRule } from './recurrence';

/**
 * El recordatorio de abonar a una deuda «sin fecha fija». No es un vencimiento: nunca hay mora ni cuota. Solo dice
 * «te toca recordar» en cada fecha que la persona escogió, hasta que abone algo.
 */

export const REMINDER_EVERY = [
  'WEEKLY',
  'SEMIMONTHLY',
  'MONTHLY',
  'BIMONTHLY',
  'QUARTERLY',
] as const;
export type ReminderEvery = (typeof REMINDER_EVERY)[number];

/** Un abono hecho hasta estos días antes de la fecha ya cuenta para ella (la mitad de lo que hay entre dos fechas). */
const EARLY_DAYS: Record<ReminderEvery, number> = {
  WEEKLY: 3,
  SEMIMONTHLY: 7,
  MONTHLY: 15,
  BIMONTHLY: 30,
  QUARTERLY: 45,
};
/** Más que lo que hay entre dos fechas de la frecuencia más larga (tres meses). */
const LOOK_DAYS = 200;

export interface DebtReminderInput {
  every: ReminderEvery;
  /** El primer día en que se recuerda. */
  from: DateKey;
  today: DateKey;
  /** Los días de los abonos hechos. */
  payments: DateKey[];
}

export interface DebtReminder {
  /** Ya tocaba recordar desde este día y no hay un abono para esa fecha (null = nada que recordar hoy). */
  due: DateKey | null;
  /** La próxima fecha en que se recordará. */
  next: DateKey | null;
}

/** El otro día de la quincena: 1 y 15, 15 y 30, 5 y 20… */
function otherHalf(day: number): number {
  if (day === 1 || day >= 30) return 15;
  return day <= 15 ? day + 15 : day - 15;
}

export function reminderRule(
  every: ReminderEvery,
  from: DateKey,
): RecurrenceRule {
  const day = dayOfKey(from);
  switch (every) {
    case 'WEEKLY':
      return { frequency: 'WEEKLY', startDate: from };
    case 'SEMIMONTHLY':
      return {
        frequency: 'SEMIMONTHLY',
        startDate: from,
        dayOfMonth: day,
        secondDay: otherHalf(day),
      };
    case 'MONTHLY':
      return { frequency: 'MONTHLY', startDate: from, dayOfMonth: day };
    case 'BIMONTHLY':
      return {
        frequency: 'MONTHLY',
        startDate: from,
        dayOfMonth: day,
        intervalCount: 2,
      };
    case 'QUARTERLY':
      return {
        frequency: 'MONTHLY',
        startDate: from,
        dayOfMonth: day,
        intervalCount: 3,
      };
  }
}

export function debtReminder(o: DebtReminderInput): DebtReminder {
  const rule = reminderRule(o.every, o.from);
  const paidFor = (date: DateKey) => {
    const since = addDaysKey(date, -EARLY_DAYS[o.every]);
    return o.payments.some((p) => p >= since);
  };
  const last = occurrencesBetween(
    rule,
    addDaysKey(o.today, -LOOK_DAYS),
    o.today,
  ).at(-1)?.dueDate;
  const coming = occurrencesBetween(
    rule,
    addDaysKey(o.today, 1),
    addDaysKey(o.from > o.today ? o.from : o.today, LOOK_DAYS),
  );
  return {
    due: last && !paidFor(last) ? last : null,
    next: coming.find((c) => !paidFor(c.dueDate))?.dueDate ?? null,
  };
}
