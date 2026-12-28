import { D, type Dec } from './decimal';
import { EngineError } from './errors';

/**
 * Fechas del motor: días de calendario «AAAA-MM-DD», sin horas ni zonas horarias.
 * Así el 13 de enero es el 13 de enero en Bogotá, en el servidor y en el teléfono.
 */
export type DateKey = string;

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Días del mes (`monthIndex` empieza en 0). */
export function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/** AAAA-MM-DD que existe de verdad en el calendario (el 30 de febrero no). */
export function isDateKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = DATE_KEY.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo - 1);
}

export function assertDateKey(value: unknown, field: string, label: string) {
  if (!isDateKey(value))
    throw new EngineError(
      'INVALID_DATE',
      `${label} no es una fecha válida (usa AAAA-MM-DD).`,
      field,
    );
}

function parts(key: DateKey): [number, number, number] {
  const m = DATE_KEY.exec(key);
  if (!m) throw new EngineError('INVALID_DATE', `Fecha no válida: ${key}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function makeKey(y: number, m: number, d: number): DateKey {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * La fecha `months` meses después de `anchor`, el mismo día del mes o el último día si ese mes es más corto:
 * del 31 de enero sale el 28 (o 29) de febrero, y del 31 de octubre el 30 de noviembre.
 */
export function addMonthsClamped(anchor: Date, months: number): Date {
  const first = new Date(
    Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + months, 1),
  );
  const y = first.getUTCFullYear();
  const m = first.getUTCMonth();
  return new Date(
    Date.UTC(y, m, Math.min(anchor.getUTCDate(), daysInMonth(y, m))),
  );
}

/**
 * Igual que `addMonthsClamped`, con fechas AAAA-MM-DD. Siempre se cuenta desde el ancla, nunca encadenado. `day`: el
 * día que se busca en cada mes, si el del ancla se acortó (el ancla es el 28 de febrero y las cuotas vencen el 31).
 */
export function addMonthsKey(
  anchor: DateKey,
  months: number,
  day?: number | null,
): DateKey {
  const [y, m, own] = parts(anchor);
  const d = day ?? own;
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total - ny * 12;
  return makeKey(ny, nm + 1, Math.min(d, daysInMonth(ny, nm)));
}

export function addDaysKey(key: DateKey, days: number): DateKey {
  const [y, m, d] = parts(key);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return makeKey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** Días de `a` a `b`: positivo si `b` es después. */
export function daysBetween(a: DateKey, b: DateKey): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return Math.round(
    (Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000,
  );
}

/** Días según 30/360 europeo (30E/360): todos los meses cuentan 30 días. */
export function days30E360(a: DateKey, b: DateKey): number {
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  return (
    (by - ay) * 360 + (bm - am) * 30 + (Math.min(bd, 30) - Math.min(ad, 30))
  );
}

/** Meses completos de calendario entre dos fechas (puede ser negativo). */
export function monthsBetween(a: DateKey, b: DateKey): number {
  const [ay, am] = parts(a);
  const [by, bm] = parts(b);
  return (by - ay) * 12 + (bm - am);
}

/** Fecha de la cuota número `index` (0 = la primera), anclada a la primera fecha (o al día `dueDay` de cada mes). */
export function dueDateAt(
  firstDue: DateKey,
  index: number,
  periodMonths: number,
  dueDay?: number | null,
): DateKey {
  return addMonthsKey(firstDue, index * periodMonths, dueDay);
}

/** El día del mes de una fecha. */
export const dayOfKey = (key: DateKey): number => parts(key)[2];

/**
 * Posición de una fecha en la «rejilla» de cuotas, en periodos: la primera cuota es 0, la segunda 1, y una fecha a
 * mitad de camino entre dos cuotas da algo como 0,5 (según los días reales de ese periodo). Sirve para partir un
 * periodo cuando hay un abono o cuando el primer periodo es más largo o más corto que los demás.
 */
export function gridPosition(
  date: DateKey,
  firstDue: DateKey,
  periodMonths: number,
  dueDay?: number | null,
): Dec {
  let m = Math.floor(monthsBetween(firstDue, date) / periodMonths);
  // Ajuste fino: g(m) ≤ fecha < g(m+1).
  while (dueDateAt(firstDue, m, periodMonths, dueDay) > date) m--;
  while (dueDateAt(firstDue, m + 1, periodMonths, dueDay) <= date) m++;
  const start = dueDateAt(firstDue, m, periodMonths, dueDay);
  const end = dueDateAt(firstDue, m + 1, periodMonths, dueDay);
  const len = daysBetween(start, end);
  const into = daysBetween(start, date);
  return new D(m).plus(new D(into).div(len));
}

/** «13 de enero de 2027». */
const MONTHS_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

export function longDateEs(key: DateKey): string {
  const [y, m, d] = parts(key);
  return `${d} de ${MONTHS_ES[m - 1]} de ${y}`;
}

/** «enero de 2027», de una fecha o de un mes (AAAA-MM). */
export function monthYearEs(key: string): string {
  const [y, m] = parts(key.length === 7 ? `${key}-01` : key);
  return `${MONTHS_ES[m - 1]} de ${y}`;
}

/** El mes de una fecha: «2027-01». */
export function monthOf(key: DateKey): string {
  return key.slice(0, 7);
}

/** Meses completos de `a` a `b` (los días cuentan: del 20 de enero al 19 de marzo es 1). Nunca negativo. */
export function fullMonthsBetween(a: DateKey, b: DateKey): number {
  if (b <= a) return 0;
  const [ay, am, ad] = parts(a);
  const [by, bm, bd] = parts(b);
  const n = (by - ay) * 12 + (bm - am) - (bd < ad ? 1 : 0);
  return Math.max(0, n);
}
