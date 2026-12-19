import { addDaysKey, type DateKey } from './dates';
import { EngineError } from './errors';
import { dayInMonth } from './recurrence';

/**
 * Los ciclos de una tarjeta de crédito: el día de corte cierra el extracto y la fecha límite es el primer día de
 * pago que viene después del corte (el mismo mes o el siguiente). Si el mes es más corto, se usa su último día.
 */

export interface CardCycle {
  /** Fecha de corte. */
  cutoff: DateKey;
  /** Fecha límite de pago de ese extracto. */
  due: DateKey;
}

function checkDay(day: number, field: string, label: string) {
  if (!Number.isInteger(day) || day < 1 || day > 31)
    throw new EngineError('INVALID_INPUT', `${label} va de 1 a 31.`, field);
}

function ym(key: DateKey): [number, number] {
  return [Number(key.slice(0, 4)), Number(key.slice(5, 7))];
}

function shiftMonth(y: number, m: number, by: number): [number, number] {
  const total = y * 12 + (m - 1) + by;
  const ny = Math.floor(total / 12);
  return [ny, total - ny * 12 + 1];
}

/** El primer corte en `date` o después (una compra del mismo día del corte entra en ese extracto). */
export function cutoffOnOrAfter(date: DateKey, statementDay: number): DateKey {
  checkDay(statementDay, 'statementDay', 'El día de corte');
  const [y, m] = ym(date);
  const here = dayInMonth(y, m, statementDay);
  if (here >= date) return here;
  const [ny, nm] = shiftMonth(y, m, 1);
  return dayInMonth(ny, nm, statementDay);
}

/** El primer corte estrictamente después de `date`. */
export function cutoffAfter(date: DateKey, statementDay: number): DateKey {
  return cutoffOnOrAfter(addDaysKey(date, 1), statementDay);
}

/** El último corte en `date` o antes. */
export function cutoffOnOrBefore(date: DateKey, statementDay: number): DateKey {
  checkDay(statementDay, 'statementDay', 'El día de corte');
  const [y, m] = ym(date);
  const here = dayInMonth(y, m, statementDay);
  if (here <= date) return here;
  const [py, pm] = shiftMonth(y, m, -1);
  return dayInMonth(py, pm, statementDay);
}

/** La fecha límite de un corte: el primer día `dueDay` después del corte. */
export function dueDateForCutoff(cutoff: DateKey, dueDay: number): DateKey {
  checkDay(dueDay, 'dueDay', 'El día límite de pago');
  const [y, m] = ym(cutoff);
  const here = dayInMonth(y, m, dueDay);
  if (here > cutoff) return here;
  const [ny, nm] = shiftMonth(y, m, 1);
  return dayInMonth(ny, nm, dueDay);
}

/** El corte siguiente a uno dado (un mes después, con el mismo día de corte). */
export function nextCutoff(cutoff: DateKey, statementDay: number): DateKey {
  const [y, m] = ym(cutoff);
  const [ny, nm] = shiftMonth(y, m, 1);
  return dayInMonth(ny, nm, statementDay);
}

/** `count` ciclos seguidos desde el primer corte en `from` o después. */
export function cyclesFrom(
  from: DateKey,
  statementDay: number,
  dueDay: number,
  count: number,
): CardCycle[] {
  const out: CardCycle[] = [];
  let cutoff = cutoffOnOrAfter(from, statementDay);
  for (let k = 0; k < count; k++) {
    out.push({ cutoff, due: dueDateForCutoff(cutoff, dueDay) });
    cutoff = nextCutoff(cutoff, statementDay);
  }
  return out;
}

/**
 * El ciclo que paga hoy: el último corte ya pasado (o de hoy) y su fecha límite; y el que viene. Sirve para decir
 * «el extracto del 15 de diciembre se paga hasta el 2 de enero» y «el próximo corte es el 15 de enero».
 */
export function currentCycles(
  today: DateKey,
  statementDay: number,
  dueDay: number,
) {
  const lastCutoff = cutoffOnOrBefore(today, statementDay);
  const last: CardCycle = {
    cutoff: lastCutoff,
    due: dueDateForCutoff(lastCutoff, dueDay),
  };
  const nextCut = cutoffAfter(today, statementDay);
  const next: CardCycle = {
    cutoff: nextCut,
    due: dueDateForCutoff(nextCut, dueDay),
  };
  return { last, next };
}
