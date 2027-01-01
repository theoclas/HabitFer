import type { Prisma } from '@prisma/client';
import { toDateKey } from '../common/date.utils';
import {
  occurrencesBetween,
  type AlertDue,
  type AlertFacts,
  type DateKey,
  type Occurrence,
  type RecurrenceRule,
} from './engine';
import { pendingOccurrences, ruleOf } from './fernance-recurring.service';
import { decimalToNumber } from './fernance.utils';

/**
 * Responsabilidades: los pagos de cada mes que no son una deuda (arriendo, servicios, suscripciones, pasajes). Por
 * dentro son los mismos «fijos» de gasto: nada se cuenta dos veces y no hay tablas nuevas. Aquí está lo que no lee la
 * base: los grupos, las sugerencias rápidas y el estado de cada vez en un mes.
 */

export const RESPONSIBILITY_GROUPS = [
  {
    key: 'vivienda',
    label: 'Vivienda',
    icon: '🏠',
    roots: ['vivienda', 'hogar'],
  },
  { key: 'servicios', label: 'Servicios', icon: '💡', roots: ['servicios'] },
  {
    key: 'suscripciones',
    label: 'Suscripciones',
    icon: '📺',
    roots: ['suscripciones', 'deporte'],
  },
  { key: 'transporte', label: 'Transporte', icon: '🚌', roots: ['transporte'] },
  { key: 'educacion', label: 'Educación', icon: '🎓', roots: ['educacion'] },
  { key: 'salud', label: 'Salud y seguros', icon: '🩺', roots: ['salud'] },
  { key: 'mascotas', label: 'Mascotas', icon: '🐾', roots: ['mascotas'] },
  { key: 'otras', label: 'Otras', icon: '📌', roots: [] as string[] },
] as const;

export type ResponsibilityGroupKey =
  (typeof RESPONSIBILITY_GROUPS)[number]['key'];

/** Lo más común, para anotarlo con un toque: solo falta el valor y el día. */
export const RESPONSIBILITY_PRESETS: readonly {
  key: string;
  name: string;
  group: ResponsibilityGroupKey;
  /** La categoría por defecto (si la persona la tiene). */
  systemKey: string;
  /** El valor cambia cada vez (luz, agua, gas, gasolina, pasajes). */
  estimated: boolean;
  frequency: 'MONTHLY' | 'YEARLY';
  /** Pasajes: valor del pasaje × viajes al día × días. */
  helper?: 'fare';
}[] = [
  {
    key: 'arriendo',
    name: 'Arriendo',
    group: 'vivienda',
    systemKey: 'vivienda-arriendo',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'administracion',
    name: 'Administración',
    group: 'vivienda',
    systemKey: 'vivienda-admin',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'luz',
    name: 'Luz',
    group: 'servicios',
    systemKey: 'servicios-luz',
    estimated: true,
    frequency: 'MONTHLY',
  },
  {
    key: 'agua',
    name: 'Agua',
    group: 'servicios',
    systemKey: 'servicios-agua',
    estimated: true,
    frequency: 'MONTHLY',
  },
  {
    key: 'gas',
    name: 'Gas',
    group: 'servicios',
    systemKey: 'servicios-gas',
    estimated: true,
    frequency: 'MONTHLY',
  },
  {
    key: 'internet',
    name: 'Internet',
    group: 'servicios',
    systemKey: 'servicios-internet',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'celular',
    name: 'Celular',
    group: 'servicios',
    systemKey: 'servicios-celular',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'netflix',
    name: 'Netflix',
    group: 'suscripciones',
    systemKey: 'suscripciones',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'spotify',
    name: 'Spotify',
    group: 'suscripciones',
    systemKey: 'suscripciones',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'gimnasio',
    name: 'Gimnasio',
    group: 'suscripciones',
    systemKey: 'deporte',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'pasajes',
    name: 'Pasajes',
    group: 'transporte',
    systemKey: 'transporte-publico',
    estimated: true,
    frequency: 'MONTHLY',
    helper: 'fare',
  },
  {
    key: 'gasolina',
    name: 'Gasolina',
    group: 'transporte',
    systemKey: 'transporte-gasolina',
    estimated: true,
    frequency: 'MONTHLY',
  },
  {
    key: 'parqueadero',
    name: 'Parqueadero',
    group: 'transporte',
    systemKey: 'transporte-parqueadero',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'soat',
    name: 'SOAT',
    group: 'transporte',
    systemKey: 'transporte-vehiculo',
    estimated: false,
    frequency: 'YEARLY',
  },
  {
    key: 'estudio',
    name: 'Colegio o universidad',
    group: 'educacion',
    systemKey: 'educacion',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'prepagada',
    name: 'Medicina prepagada',
    group: 'salud',
    systemKey: 'salud-prepagada',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'seguro',
    name: 'Seguro',
    group: 'salud',
    systemKey: 'salud-prepagada',
    estimated: false,
    frequency: 'MONTHLY',
  },
  {
    key: 'predial',
    name: 'Predial',
    group: 'vivienda',
    systemKey: 'vivienda',
    estimated: false,
    frequency: 'YEARLY',
  },
  {
    key: 'mascotas',
    name: 'Mascotas',
    group: 'mascotas',
    systemKey: 'mascotas',
    estimated: false,
    frequency: 'MONTHLY',
  },
];

/** El grupo de una responsabilidad por su categoría (o la categoría de arriba); sin categoría, «Otras». */
export function groupOfCategory(
  category: {
    systemKey: string | null;
    parent?: { systemKey: string | null } | null;
  } | null,
): ResponsibilityGroupKey {
  const key = category?.parent?.systemKey ?? category?.systemKey ?? null;
  if (!key) return 'otras';
  const root = key.split('-')[0];
  return (
    RESPONSIBILITY_GROUPS.find((g) =>
      (g.roots as readonly string[]).includes(root),
    )?.key ?? 'otras'
  );
}

export type ResponsibilityStatus =
  'PAID' | 'SKIPPED' | 'OVERDUE' | 'TODAY' | 'PENDING';

/** Lo que ya se hizo con una vez: confirmada (con lo pagado de verdad) o saltada. */
export interface DoneOccurrence {
  status: 'CONFIRMED' | 'SKIPPED';
  paidAmount: number | null;
  paidDate: DateKey | null;
}

export interface MonthOccurrence {
  /** La fecha que le toca (la llave de esa vez). */
  dueDate: DateKey;
  /** La fecha real (corrida si cae en fin de semana). */
  date: DateKey;
  status: ResponsibilityStatus;
  /** Lo que se planeó (en la moneda de la cuenta). */
  amount: number;
  /** Lo que se pagó de verdad (si ya se pagó). */
  paidAmount: number | null;
  paidDate: DateKey | null;
}

/** El estado de una vez: pagada, saltada, se pasó la fecha, vence hoy o por pagar. */
export function occurrenceStatus(
  o: Occurrence,
  done: DoneOccurrence | undefined,
  today: DateKey,
): ResponsibilityStatus {
  if (done?.status === 'CONFIRMED') return 'PAID';
  if (done?.status === 'SKIPPED') return 'SKIPPED';
  if (o.date < today) return 'OVERDUE';
  if (o.date === today) return 'TODAY';
  return 'PENDING';
}

function toMonthOccurrence(
  o: Occurrence,
  done: DoneOccurrence | undefined,
  today: DateKey,
  amount: number,
): MonthOccurrence {
  const status = occurrenceStatus(o, done, today);
  return {
    dueDate: o.dueDate,
    date: o.date,
    status,
    amount,
    paidAmount: status === 'PAID' ? (done?.paidAmount ?? amount) : null,
    paidDate: status === 'PAID' ? (done?.paidDate ?? o.date) : null,
  };
}

/**
 * Las veces de un mes (por su fecha real) con su estado y, si el mes es el de hoy, las de antes que quedaron sin pagar
 * (de los últimos dos meses, como en el resto de FerFinance).
 */
export function monthOccurrences(
  rule: RecurrenceRule,
  range: { from: DateKey; to: DateKey },
  done: Map<DateKey, DoneOccurrence>,
  today: DateKey,
  amount: number,
): { thisMonth: MonthOccurrence[]; earlier: MonthOccurrence[] } {
  const thisMonth = occurrencesBetween(rule, range.from, range.to).map((o) =>
    toMonthOccurrence(o, done.get(o.dueDate), today, amount),
  );
  const isCurrent = range.from <= today && today <= range.to;
  const earlier = isCurrent
    ? pendingOccurrences(rule, new Set(done.keys()), today)
        .filter((o) => o.date < range.from)
        .map((o) => toMonthOccurrence(o, undefined, today, amount))
    : [];
  return { thisMonth, earlier };
}

/** Lo que los avisos leen de un fijo. */
type AlertRecurring = Parameters<typeof ruleOf>[0] & {
  id: string;
  name: string;
  type: string;
  amount: Prisma.Decimal | number;
  estimated: boolean;
  archivedAt: Date | null;
  account: { currency: string; archivedAt: Date | null };
  occurrences: { dueDate: Date }[];
};

/**
 * Para los avisos: los ingresos y las transferencias fijas que ya tocaban (hoy o en los últimos dos meses) y nadie ha
 * marcado. Solo se pregunta: no se anota nada.
 */
export function recurringToConfirm(
  rows: AlertRecurring[],
  today: DateKey,
): NonNullable<AlertFacts['toConfirm']> {
  const out: NonNullable<AlertFacts['toConfirm']> = [];
  for (const r of rows) {
    if (r.type === 'EXPENSE' || r.archivedAt || r.account.archivedAt) continue;
    const amount = decimalToNumber(r.amount);
    if (amount <= 0) continue;
    const rule = ruleOf(r);
    const done = new Set(r.occurrences.map((o) => toDateKey(o.dueDate)));
    for (const o of [
      ...pendingOccurrences(rule, done, today),
      ...occurrencesBetween(rule, today, today).filter(
        (x) => !done.has(x.dueDate),
      ),
    ])
      out.push({
        ref: `recurring:${r.id}`,
        id: r.id,
        kind: r.type === 'INCOME' ? 'income' : 'transfer',
        name: r.name,
        date: o.date,
        amount,
        currency: r.account.currency,
        estimated: r.estimated,
      });
  }
  return out;
}

/**
 * Para los avisos: lo que hay que pagar de las responsabilidades (los fijos de gasto activos). Lo que se pasó sin
 * marcar (de los últimos dos meses) y lo que viene hasta `limit`, por su fecha real. Lo hecho (pagado o saltado) no.
 */
export function responsibilityDues(
  rows: AlertRecurring[],
  today: DateKey,
  limit: DateKey,
): AlertDue[] {
  const out: AlertDue[] = [];
  for (const r of rows) {
    if (r.type !== 'EXPENSE' || r.archivedAt || r.account.archivedAt) continue;
    const amount = decimalToNumber(r.amount);
    if (amount <= 0) continue;
    const rule = ruleOf(r);
    const done = new Set(r.occurrences.map((o) => toDateKey(o.dueDate)));
    const open = [
      ...pendingOccurrences(rule, done, today),
      ...occurrencesBetween(rule, today, limit).filter(
        (o) => !done.has(o.dueDate),
      ),
    ];
    for (const o of open)
      out.push({
        ref: `bill:${r.id}`,
        id: r.id,
        kind: 'bill',
        name: r.name,
        dueDate: o.date,
        amount,
        currency: r.account.currency,
        estimated: r.estimated,
      });
  }
  return out;
}
