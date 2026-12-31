import { addDaysKey, daysBetween, isDateKey, type DateKey } from './dates';
import { cents, dec, moneyStr, ZERO, type Dec, type DecLike } from './decimal';
import { EngineError } from './errors';

/**
 * El flujo de caja día por día: saldo al empezar, lo que entra, lo que sale y el saldo al terminar cada día. Lo real y
 * lo proyectado llegan ya separados (la API decide qué es cada cosa); aquí solo se suma, se agrupa por quincena y se
 * buscan el punto más bajo y los días en rojo.
 */

export const CASH_EVENT_KINDS = [
  'INCOME',
  'EXPENSE',
  'TRANSFER',
  'INSTALLMENT',
  'CARD_PAYMENT',
  'PLAN_PAYMENT',
  'CARD_CUTOFF',
  'CARD_DUE',
  /** La fecha de una meta (solo como aviso, sin plata). */
  'GOAL',
] as const;
export type CashEventKind = (typeof CASH_EVENT_KINDS)[number];

export interface CashLine {
  key: string;
  name: string;
  group: 'INCOME' | 'DEBT' | 'FIXED' | 'OTHER';
  icon?: string | null;
}

export interface CashEvent {
  date: DateKey;
  /** Con signo: positivo entra, negativo sale. Cero = solo un aviso (el corte de una tarjeta, la fecha de una meta). */
  amount: DecLike;
  kind: CashEventKind;
  label: string;
  /** Proyectado (todavía no pasa) o real (ya está en los movimientos). */
  projected: boolean;
  /** Le tocaba antes y no se ha confirmado: se cuenta hoy. */
  overdue?: boolean;
  /** Valor estimado (un fijo que cambia, un mínimo calculado). */
  estimated?: boolean;
  /** Para abrir lo que lo originó: «recurring:<id>», «installment:<id>», «card:<id>»… */
  ref?: string;
  /** La fecha que le tocaba (para confirmar un fijo), si es otra. */
  dueDate?: DateKey;
  currency?: string;
  /** En otra moneda: el valor original. */
  originalAmount?: string;
  /** Un ingreso que le tocaba antes y no se ha confirmado no suma: lo que se esperaba. */
  expected?: string;
  /** Su fila en la vista por quincenas: lo planeado y lo pagado de una misma cosa van juntos. */
  line?: CashLine;
}

export interface CashEventOut extends Omit<CashEvent, 'amount'> {
  amount: string;
}

export interface CashDay {
  date: DateKey;
  opening: string;
  income: string;
  expense: string;
  closing: string;
  /** Desde hoy, el saldo es proyectado. */
  projected: boolean;
  events: CashEventOut[];
}

export interface CashPeriod {
  /** «2027-01-Q1»: la primera quincena (1 al 15) o la segunda (16 al final). */
  key: string;
  from: DateKey;
  to: DateKey;
  income: string;
  expense: string;
  net: string;
  closing: string;
  lowest: string;
}

export interface Cashflow {
  from: DateKey;
  to: DateKey;
  opening: string;
  closing: string;
  income: string;
  expense: string;
  days: CashDay[];
  quincenas: CashPeriod[];
  lowest: { date: DateKey; balance: string };
  /** Días que terminan con saldo negativo (desde hoy). */
  negativeDays: DateKey[];
}

/** Hasta 3 meses largos por pedido. */
export const MAX_CASHFLOW_DAYS = 93;

export function quincenaKey(date: DateKey): string {
  return `${date.slice(0, 7)}-${Number(date.slice(8, 10)) <= 15 ? 'Q1' : 'Q2'}`;
}

export function buildCashflow(input: {
  from: DateKey;
  to: DateKey;
  today: DateKey;
  /** Saldo al empezar el día `from`. */
  opening: DecLike;
  events: CashEvent[];
}): Cashflow {
  const { from, to, today } = input;
  if (!isDateKey(from) || !isDateKey(to))
    throw new EngineError('INVALID_DATE', 'Las fechas no son válidas.', 'from');
  if (to < from)
    throw new EngineError('DATE_ORDER', '«Hasta» es antes de «desde».', 'to');
  if (daysBetween(from, to) + 1 > MAX_CASHFLOW_DAYS)
    throw new EngineError(
      'INVALID_INPUT',
      `El calendario muestra hasta ${MAX_CASHFLOW_DAYS} días de una vez.`,
      'to',
    );

  const byDay = new Map<DateKey, CashEvent[]>();
  for (const e of input.events) {
    if (!isDateKey(e.date) || e.date < from || e.date > to) continue;
    const list = byDay.get(e.date) ?? [];
    list.push(e);
    byDay.set(e.date, list);
  }

  const days: CashDay[] = [];
  const periods = new Map<
    string,
    {
      from: DateKey;
      to: DateKey;
      income: Dec;
      expense: Dec;
      closing: Dec;
      lowest: Dec;
    }
  >();
  let balance = cents(input.opening);
  let income = ZERO;
  let expense = ZERO;
  let lowest = { date: from, balance };
  const negativeDays: DateKey[] = [];

  for (let date = from; date <= to; date = addDaysKey(date, 1)) {
    const opening = balance;
    let dayIn = ZERO;
    let dayOut = ZERO;
    const events = (byDay.get(date) ?? []).sort((a, b) =>
      dec(b.amount).comparedTo(dec(a.amount)),
    );
    for (const e of events) {
      const v = cents(e.amount);
      if (v.gt(0)) dayIn = dayIn.plus(v);
      else dayOut = dayOut.plus(v.neg());
    }
    balance = opening.plus(dayIn).minus(dayOut);
    income = income.plus(dayIn);
    expense = expense.plus(dayOut);
    if (balance.lt(lowest.balance)) lowest = { date, balance };
    if (date >= today && balance.lt(0)) negativeDays.push(date);
    days.push({
      date,
      opening: moneyStr(opening),
      income: moneyStr(dayIn),
      expense: moneyStr(dayOut),
      closing: moneyStr(balance),
      projected: date >= today,
      events: events.map((e) => ({ ...e, amount: moneyStr(cents(e.amount)) })),
    });
    const key = quincenaKey(date);
    const p = periods.get(key);
    if (!p)
      periods.set(key, {
        from: date,
        to: date,
        income: dayIn,
        expense: dayOut,
        closing: balance,
        lowest: balance,
      });
    else {
      p.to = date;
      p.income = p.income.plus(dayIn);
      p.expense = p.expense.plus(dayOut);
      p.closing = balance;
      if (balance.lt(p.lowest)) p.lowest = balance;
    }
  }

  return {
    from,
    to,
    opening: moneyStr(input.opening),
    closing: moneyStr(balance),
    income: moneyStr(income),
    expense: moneyStr(expense),
    days,
    quincenas: [...periods.entries()].map(([key, p]) => ({
      key,
      from: p.from,
      to: p.to,
      income: moneyStr(p.income),
      expense: moneyStr(p.expense),
      net: moneyStr(p.income.minus(p.expense)),
      closing: moneyStr(p.closing),
      lowest: moneyStr(p.lowest),
    })),
    lowest: { date: lowest.date, balance: moneyStr(lowest.balance) },
    negativeDays,
  };
}
