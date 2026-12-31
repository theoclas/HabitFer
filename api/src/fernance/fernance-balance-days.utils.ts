import { cents, dec, ZERO, type DateKey, type Dec } from './engine';

/**
 * «Día a día» y «Hoja», dentro del Balance: los mismos movimientos del balance, contados día por día (qué entró, en qué
 * se fue y con cuánto quedaste) y en una hoja de concepto por fecha. No hay reglas nuevas: solo se agrupa lo que el
 * balance ya contó, así los totales son los mismos, al centavo.
 */

export type DaySection =
  'income' | 'fixed' | 'debts' | 'daily' | 'transfer' | 'adjustment';

/** Un movimiento del balance, con lo necesario para agruparlo. */
export type DayFlow = {
  date: DateKey;
  projected: boolean;
  section: DaySection;
  income: Dec;
  out: Dec;
  /** Lo que cambió el total sin ser ingreso ni gasto (con otro libro u otra cuenta, y los cuadres). */
  other: Dec;
  /** El concepto: el nombre corto del movimiento. */
  label: string;
  /** La fila de «De dónde entra» o «En qué se va» (categoría, responsabilidad o crédito). */
  row: { key: string; label: string; icon: string | null } | null;
  /** Un ingreso que no es de cada mes. */
  extra: boolean;
  icon: string | null;
};

type Column = { key: string; from: DateKey; to: DateKey };

export type SheetSection = 'income' | 'fixed' | 'debts' | 'daily' | 'other';
const SHEET_SECTIONS: { key: SheetSection; label: string }[] = [
  { key: 'income', label: 'Entró' },
  { key: 'fixed', label: 'Fijos' },
  { key: 'debts', label: 'Deudas' },
  { key: 'daily', label: 'Día a día' },
  { key: 'other', label: 'Otros movimientos' },
];
const OUT_SECTIONS = ['fixed', 'debts', 'daily'] as const;

const money = (d: Dec) => Number(cents(d).toFixed(2));
const pct = (part: Dec, base: Dec): number | null =>
  base.isZero() ? null : Number(part.div(base).times(100).toFixed(1));
const sum = (list: DayFlow[], pick: (f: DayFlow) => Dec) =>
  list.reduce((s, f) => s.plus(pick(f)), ZERO);

/** Dos nombres escritos distinto («Café del parque», «cafe  del parque») son el mismo concepto. */
export const conceptKey = (label: string) =>
  label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Qué parte de lo que entró (o de lo que salió) ese día fue cada movimiento: lo que ya pasó y lo que se espera. */
export function daySharesOf(flows: DayFlow[]): (number | null)[] {
  const totals = new Map<DateKey, { income: Dec; out: Dec }>();
  for (const f of flows) {
    const t = totals.get(f.date) ?? { income: ZERO, out: ZERO };
    totals.set(f.date, {
      income: t.income.plus(f.income),
      out: t.out.plus(f.out),
    });
  }
  return flows.map((f) => {
    const t = totals.get(f.date);
    if (!t) return null;
    if (!f.income.isZero()) return pct(f.income, t.income);
    return f.out.isZero() ? null : pct(f.out, t.out);
  });
}

/** Los días con movimientos: con cuánto empezaste, qué entró, en qué salió y con cuánto quedaste. */
export function daysOf(
  flows: DayFlow[],
  balances: {
    today: DateKey;
    opening: Dec;
    before: (date: DateKey) => DateKey;
    realAt: Map<DateKey, Dec>;
    projAt: Map<DateKey, Dec>;
  },
) {
  const byDay = new Map<DateKey, DayFlow[]>();
  for (const f of flows) byDay.set(f.date, [...(byDay.get(f.date) ?? []), f]);
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const real = list.filter((f) => !f.projected);
      const projected = list.filter((f) => f.projected);
      const outAll = sum(list, (f) => f.out);
      const prev = balances.before(date);
      const opening =
        (date > balances.today
          ? balances.projAt.get(prev)
          : balances.realAt.get(prev)) ?? balances.opening;
      const closing = balances.realAt.get(date);
      const expected = balances.projAt.get(date);
      return {
        date,
        opening: money(opening),
        income: money(sum(real, (f) => f.income)),
        outflow: money(sum(real, (f) => f.out)),
        projectedIncome: money(sum(projected, (f) => f.income)),
        projectedOutflow: money(sum(projected, (f) => f.out)),
        /** Con otro libro u otra cuenta, y los cuadres con el banco. */
        other: money(sum(list, (f) => f.other)),
        /** Con cuánto quedaste (null después de hoy) y con cuánto quedarías (null antes de hoy). */
        closing: closing === undefined ? null : money(closing),
        projectedClosing: expected === undefined ? null : money(expected),
        /** En qué salió, con lo que falta por salir; `pct` es sobre todo lo de ese día. */
        out: OUT_SECTIONS.map((section) => {
          const mine = list.filter((f) => f.section === section);
          return {
            section,
            amount: money(
              sum(
                real.filter((f) => mine.includes(f)),
                (f) => f.out,
              ),
            ),
            projected: money(
              sum(
                projected.filter((f) => mine.includes(f)),
                (f) => f.out,
              ),
            ),
            pct: pct(
              sum(mine, (f) => f.out),
              outAll,
            ),
          };
        }).filter((s) => s.amount !== 0 || s.projected !== 0),
      };
    });
}

/**
 * La hoja: cada concepto es una fila y cada fecha con movimientos una columna (días, semanas o meses). Las deudas van por
 * crédito, los fijos por responsabilidad y los ingresos por categoría. El día a día va por su nombre si se mira por
 * días y, en periodos más largos, por categoría.
 */
export function sheetOf(flows: DayFlow[], buckets: Column[], byName: boolean) {
  const colOf = (date: DateKey) =>
    buckets.findIndex((b) => b.from <= date && date <= b.to);
  type Cell = { amount: Dec; projected: Dec };
  type Acc = {
    key: string;
    label: string;
    icon: string | null;
    extra: boolean;
    cells: Map<number, Cell>;
  };
  const used = new Set<number>();
  const sections = new Map<SheetSection, Map<string, Acc>>();
  for (const f of flows) {
    const section: SheetSection =
      f.section === 'transfer' || f.section === 'adjustment'
        ? 'other'
        : f.section;
    const value =
      section === 'income' ? f.income : section === 'other' ? f.other : f.out;
    const col = colOf(f.date);
    // Pasar plata entre tus cuentas no cambia nada de lo que se mira.
    if (value.isZero() || col < 0) continue;
    const named =
      section === 'daily'
        ? byName
        : !f.row ||
          f.row.key.startsWith('none') ||
          f.row.key.startsWith('manual-');
    const label =
      f.section === 'adjustment'
        ? 'Cuadre con el banco'
        : named
          ? f.label
          : (f.row?.label ?? f.label);
    const key =
      (named ? `name:${conceptKey(label)}` : (f.row?.key ?? '')) +
      (named && f.extra ? ':extra' : '');
    const rows = sections.get(section) ?? new Map<string, Acc>();
    const acc = rows.get(key) ?? {
      key,
      label,
      icon: named ? f.icon : (f.row?.icon ?? f.icon),
      extra: f.extra,
      cells: new Map<number, Cell>(),
    };
    const cell = acc.cells.get(col) ?? { amount: ZERO, projected: ZERO };
    acc.cells.set(
      col,
      f.projected
        ? { ...cell, projected: cell.projected.plus(value) }
        : { ...cell, amount: cell.amount.plus(value) },
    );
    rows.set(key, acc);
    sections.set(section, rows);
    used.add(col);
  }
  const cols = [...used].sort((a, b) => a - b);
  const line = (cells: Map<number, Cell>[]) => {
    let amount = ZERO;
    let projected = ZERO;
    const out = cols.map((c) => {
      const real = cells.reduce((s, m) => s.plus(m.get(c)?.amount ?? 0), ZERO);
      const proj = cells.reduce(
        (s, m) => s.plus(m.get(c)?.projected ?? 0),
        ZERO,
      );
      amount = amount.plus(real);
      projected = projected.plus(proj);
      return { amount: money(real), projected: money(proj) };
    });
    return { cells: out, total: money(amount), projected: money(projected) };
  };
  return {
    /** Solo las fechas con movimientos (las demás quedarían vacías). */
    columns: cols.map((c) => buckets[c].key),
    sections: SHEET_SECTIONS.filter((s) => sections.has(s.key)).map((s) => {
      const rows = [...(sections.get(s.key)?.values() ?? [])];
      return {
        key: s.key,
        label: s.label,
        ...line(rows.map((r) => r.cells)),
        rows: rows
          .map(({ cells, ...r }) => ({ ...r, ...line([cells]) }))
          .sort(
            (a, b) =>
              dec(Math.abs(b.total + b.projected)).cmp(
                Math.abs(a.total + a.projected),
              ) || a.label.localeCompare(b.label, 'es'),
          ),
      };
    }),
  };
}
