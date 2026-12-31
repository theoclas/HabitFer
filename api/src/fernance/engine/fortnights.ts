import type { DateKey } from './dates';
import type { Cashflow, CashEventKind, CashEventOut } from './cashflow';
import { quincenaKey } from './cashflow';
import { dec, minDec, moneyStr, ZERO, type Dec } from './decimal';

/**
 * El mes por quincenas, como en una hoja: una fila por cada cosa que entra o que se paga y una columna por quincena. No
 * calcula plata nueva: reparte los mismos eventos del calendario, así que sus totales son los del calendario.
 */

export const FORTNIGHT_GROUPS = ['INCOME', 'DEBT', 'FIXED', 'OTHER'] as const;
export type FortnightGroup = (typeof FORTNIGHT_GROUPS)[number];

/** Lo que falta por pagar, lo que ya se pagó, un poco de cada uno, o un ingreso que no has confirmado. */
export type CellStatus = 'PAID' | 'PENDING' | 'PARTIAL' | 'UNCONFIRMED';

export interface FortnightEvent {
  date: DateKey;
  amount: string;
  kind: CashEventKind;
  label: string;
  projected: boolean;
  overdue: boolean;
  estimated: boolean;
  ref: string | null;
  dueDate: DateKey | null;
  expected: string | null;
}

export interface FortnightCell {
  /** Lo que entra o lo que se paga en la quincena (sin signo; negativo = al revés de su grupo). */
  amount: string;
  /** De eso, lo que ya pasó de verdad. */
  done: string;
  /** Lo que todavía es un plan. */
  pending: string;
  /** Un ingreso que ya debía llegar y no has confirmado: no suma. */
  expected: string;
  status: CellStatus;
  estimated: boolean;
  overdue: boolean;
  events: FortnightEvent[];
}

export interface FortnightRow {
  key: string;
  name: string;
  icon: string | null;
  group: FortnightGroup;
  /** Una por quincena (null = nada). */
  cells: (FortnightCell | null)[];
  total: string;
}

export interface FortnightTotals {
  key: string;
  from: DateKey;
  to: DateKey;
  /** Con cuánto empieza. */
  opening: string;
  income: string;
  incomeDone: string;
  expense: string;
  expenseDone: string;
  expensePending: string;
  /** Lo que entra menos lo que se paga. */
  net: string;
  /** Con cuánto termina. */
  closing: string;
  /** El día más apretado. */
  lowest: { date: DateKey; balance: string };
  past: boolean;
  current: boolean;
}

export interface FortnightTable {
  columns: FortnightTotals[];
  rows: FortnightRow[];
}

/** Un evento sin fila propia va en «Otros». */
function lineOf(e: CashEventOut) {
  if (e.line) return e.line;
  const entra = dec(e.amount).gt(0);
  return {
    key: entra ? 'other:in' : 'other:out',
    name: entra ? 'Otros ingresos' : 'Otros gastos',
    group: (entra ? 'INCOME' : 'OTHER') as FortnightGroup,
    icon: null,
  };
}

export function fortnightTable(flow: Cashflow, today: DateKey): FortnightTable {
  const index = new Map(flow.quincenas.map((q, i) => [q.key, i]));
  const currentKey = quincenaKey(today);
  const totals = flow.quincenas.map(() => ({
    incomeDone: ZERO,
    expenseDone: ZERO,
    opening: ZERO,
    lowest: null as { date: DateKey; balance: Dec } | null,
  }));
  const rows = new Map<
    string,
    {
      name: string;
      icon: string | null;
      group: FortnightGroup;
      first: DateKey;
      events: FortnightEvent[][];
    }
  >();
  for (const day of flow.days) {
    const i = index.get(quincenaKey(day.date));
    if (i === undefined) continue;
    const t = totals[i];
    const closing = dec(day.closing);
    if (!t.lowest) t.opening = dec(day.opening);
    if (!t.lowest || closing.lt(t.lowest.balance))
      t.lowest = { date: day.date, balance: closing };
    for (const e of day.events) {
      const v = dec(e.amount);
      // Los avisos sin plata (cortes, metas) no son una fila; un ingreso sin confirmar sí.
      if (v.isZero() && !e.expected) continue;
      if (!e.projected) {
        if (v.gt(0)) t.incomeDone = t.incomeDone.plus(v);
        else t.expenseDone = t.expenseDone.plus(v.neg());
      }
      const line = lineOf(e);
      const row = rows.get(line.key) ?? {
        name: line.name,
        icon: line.icon ?? null,
        group: line.group,
        first: day.date,
        events: flow.quincenas.map((): FortnightEvent[] => []),
      };
      row.events[i].push({
        date: day.date,
        amount: e.amount,
        kind: e.kind,
        label: e.label,
        projected: e.projected,
        overdue: Boolean(e.overdue),
        estimated: Boolean(e.estimated),
        ref: e.ref ?? null,
        dueDate: e.dueDate ?? null,
        expected: e.expected ?? null,
      });
      rows.set(line.key, row);
    }
  }

  const cellOf = (
    events: FortnightEvent[],
    sign: 1 | -1,
  ): FortnightCell | null => {
    if (!events.length) return null;
    const sum = (list: FortnightEvent[]) =>
      list.reduce((s, e) => s.plus(dec(e.amount).times(sign)), ZERO);
    const real = events.filter((e) => !e.projected);
    const plan = events.filter((e) => e.projected);
    const expected = events.reduce((s, e) => s.plus(e.expected ?? 0), ZERO);
    const waiting = plan.filter((e) => !dec(e.amount).isZero());
    return {
      amount: moneyStr(sum(events)),
      done: moneyStr(sum(real)),
      pending: moneyStr(sum(plan)),
      expected: moneyStr(expected),
      status: waiting.length
        ? real.length
          ? 'PARTIAL'
          : 'PENDING'
        : real.length
          ? 'PAID'
          : 'UNCONFIRMED',
      estimated: plan.some((e) => e.estimated),
      overdue: plan.some((e) => e.overdue),
      events,
    };
  };

  return {
    columns: flow.quincenas.map((q, i) => {
      const t = totals[i];
      return {
        key: q.key,
        from: q.from,
        to: q.to,
        opening: moneyStr(t.opening),
        income: q.income,
        incomeDone: moneyStr(t.incomeDone),
        expense: q.expense,
        expenseDone: moneyStr(minDec(t.expenseDone, dec(q.expense))),
        expensePending: moneyStr(dec(q.expense).minus(t.expenseDone)),
        net: q.net,
        closing: q.closing,
        lowest: {
          date: t.lowest?.date ?? q.from,
          balance: moneyStr(t.lowest?.balance ?? ZERO),
        },
        past: q.to < today,
        current: q.key === currentKey,
      };
    }),
    rows: [...rows]
      .map(([key, r]) => {
        const cells = r.events.map((list) =>
          cellOf(list, r.group === 'INCOME' ? 1 : -1),
        );
        return {
          key,
          name: r.name,
          icon: r.icon,
          group: r.group,
          first: r.first,
          cells,
          total: moneyStr(
            cells.reduce((s, c) => s.plus(c ? dec(c.amount) : ZERO), ZERO),
          ),
        };
      })
      .sort(
        (a, b) =>
          FORTNIGHT_GROUPS.indexOf(a.group) -
            FORTNIGHT_GROUPS.indexOf(b.group) ||
          a.first.localeCompare(b.first) ||
          a.name.localeCompare(b.name, 'es'),
      )
      .map(({ key, name, icon, group, cells, total }) => ({
        key,
        name,
        icon,
        group,
        cells,
        total,
      })),
  };
}
