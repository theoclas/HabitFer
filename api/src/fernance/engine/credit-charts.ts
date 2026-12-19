import { dec, moneyStr, sumDec, ZERO, type Dec, type DecLike } from './decimal';
import { monthOf, type DateKey } from './dates';
import type { ScheduleRow } from './types';

/**
 * Las series de las gráficas de un crédito (sección 24): todo sale de las tablas que arma el motor y de los pagos
 * registrados. Aquí solo se agrupan y se suman (con decimales exactos); no se inventa ningún punto.
 */

export interface YearSplit {
  year: string;
  principal: string;
  interest: string;
  /** Seguros, cargos e intereses de mora. */
  charges: string;
  total: string;
}

/** Capital, intereses y cargos de cada año de la tabla (cuotas y abonos). */
export function yearSplit(rows: ScheduleRow[]): YearSplit[] {
  const by = new Map<string, { p: Dec; i: Dec; c: Dec }>();
  for (const r of rows) {
    const y = r.date.slice(0, 4);
    const cur = by.get(y) ?? { p: ZERO, i: ZERO, c: ZERO };
    cur.p = cur.p.plus(r.principal);
    cur.i = cur.i.plus(r.interest);
    cur.c = cur.c.plus(r.insurance).plus(r.fees).plus(r.lateInterest);
    by.set(y, cur);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year, v]) => ({
      year,
      principal: moneyStr(v.p),
      interest: moneyStr(v.i),
      charges: moneyStr(v.c),
      total: moneyStr(v.p.plus(v.i).plus(v.c)),
    }));
}

export interface InstallmentSplit {
  seq: number;
  date: DateKey;
  principal: string;
  interest: string;
  charges: string;
  payment: string;
}

/** Cómo se reparte cada cuota: capital, intereses y cargos (las filas de abonos no son cuotas). */
export function installmentSplit(rows: ScheduleRow[]): InstallmentSplit[] {
  return rows
    .filter((r) => r.kind === 'INSTALLMENT')
    .map((r, k) => ({
      seq: r.seq ?? k + 1,
      date: r.date,
      principal: moneyStr(r.principal),
      interest: moneyStr(r.interest),
      charges: moneyStr(dec(r.insurance).plus(r.fees).plus(r.lateInterest)),
      payment: moneyStr(r.payment),
    }));
}

export interface BalancePoint {
  date: DateKey;
  /** Lo que se debía de verdad ese día (pasado). */
  real: string | null;
  /** Lo que se deberá según la tabla (futuro). */
  projected: string | null;
}

/**
 * El saldo en el tiempo: lo real (desde el saldo con que empezaron las condiciones, menos lo que cada pago bajó el
 * capital) hasta hoy, y lo proyectado (las filas que faltan) desde hoy. El punto de hoy lleva los dos, para que las
 * líneas se unan.
 */
export function balanceTimeline(input: {
  start: { date: DateKey; balance: DecLike };
  /** Lo que bajó el saldo en cada pago real (fecha y monto), en cualquier orden. */
  reductions: { date: DateKey; amount: DecLike }[];
  today: DateKey;
  /** El saldo de hoy (el que dice el crédito, no la suma de arriba: manda lo que registró el sistema). */
  current: DecLike;
  /** Las filas que faltan (después de hoy): fecha y saldo al cerrar. */
  future: { date: DateKey; balance: DecLike }[];
}): BalancePoint[] {
  const pts = new Map<DateKey, BalancePoint>();
  const put = (date: DateKey, k: 'real' | 'projected', v: DecLike) => {
    const p = pts.get(date) ?? { date, real: null, projected: null };
    p[k] = moneyStr(v);
    pts.set(date, p);
  };
  if (input.start.date <= input.today) {
    put(input.start.date, 'real', input.start.balance);
    let bal = dec(input.start.balance);
    const sorted = [...input.reductions]
      .filter((r) => r.date >= input.start.date && r.date <= input.today)
      .sort((a, b) => a.date.localeCompare(b.date));
    for (const r of sorted) {
      bal = bal.minus(r.amount);
      put(r.date, 'real', bal.isNegative() ? ZERO : bal);
    }
  }
  put(input.today, 'real', input.current);
  put(input.today, 'projected', input.current);
  for (const f of input.future)
    if (f.date > input.today) put(f.date, 'projected', f.balance);
  return [...pts.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export interface PaidVsExpectedPoint {
  month: string;
  /** Lo que la tabla pedía hasta ese mes (acumulado). */
  expected: string;
  /** Lo que pagaste de verdad hasta ese mes (acumulado). */
  paid: string;
}

/**
 * Lo pagado de verdad frente a lo que tocaba, acumulado por mes, desde el primer mes con algo hasta el mes de hoy.
 * Lo que tocaba: las cuotas que ya vencieron (hasta hoy: una de este mes que todavía no vence no cuenta); lo pagado:
 * los pagos (cuotas, abonos y pagos de antes) por su fecha.
 */
export function paidVsExpected(input: {
  today: DateKey;
  expected: { date: DateKey; amount: DecLike }[];
  paid: { date: DateKey; amount: DecLike }[];
}): PaidVsExpectedPoint[] {
  const thisMonth = monthOf(input.today);
  const exp = input.expected.filter((e) => e.date <= input.today);
  const pay = input.paid.filter((p) => p.date <= input.today);
  const months = [
    ...new Set([...exp, ...pay].map((x) => monthOf(x.date))),
  ].sort();
  if (!months.length) return [];
  const all: string[] = [];
  let [y, m] = months[0].split('-').map(Number);
  const [ey, em] = thisMonth.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    all.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (all.length > 720) break;
  }
  const sumUntil = (
    list: { date: DateKey; amount: DecLike }[],
    month: string,
  ) =>
    sumDec(
      list.filter((x) => monthOf(x.date) <= month).map((x) => dec(x.amount)),
    );
  return all.map((month) => ({
    month,
    expected: moneyStr(sumUntil(exp, month)),
    paid: moneyStr(sumUntil(pay, month)),
  }));
}

/** Varias series de saldo en una tabla por fecha (null donde una serie no tiene punto: la gráfica las une). */
export function mergeSeries<K extends string>(
  series: { key: K; points: { date: DateKey; balance: DecLike }[] }[],
): ({ date: DateKey } & Record<K, string | null>)[] {
  const dates = [
    ...new Set(series.flatMap((s) => s.points.map((p) => p.date))),
  ].sort();
  const maps = series.map((s) => ({
    key: s.key,
    map: new Map(s.points.map((p) => [p.date, moneyStr(p.balance)])),
  }));
  return dates.map((date) => {
    const row = { date } as { date: DateKey } & Record<K, string | null>;
    for (const s of maps)
      (row as Record<string, string | null>)[s.key] = s.map.get(date) ?? null;
    return row;
  });
}

/**
 * El saldo de una tabla en el tiempo: el de partida (el día `startDate`, si es antes de la primera fila) y el que deja
 * cada fila. Si dos filas caen el mismo día (un abono y una cuota), queda el saldo de la última: un punto por día.
 */
export function balancesOf(
  rows: ScheduleRow[],
  startDate?: DateKey | null,
): { date: DateKey; balance: string }[] {
  if (!rows.length) return [];
  const out = new Map<DateKey, string>();
  if (startDate && startDate < rows[0].date)
    out.set(startDate, rows[0].openingBalance);
  for (const r of rows) out.set(r.date, r.closingBalance);
  return [...out.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, balance]) => ({ date, balance }));
}
