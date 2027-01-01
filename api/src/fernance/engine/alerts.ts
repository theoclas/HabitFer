import { dec, maxDec, minDec, ZERO, type DecLike } from './decimal';
import { daysBetween, longDateEs, type DateKey } from './dates';
import { fmtMoney, plural } from './format';
import type { HealthFlag } from './health';

/**
 * Los avisos de FerFinance (sección 26). Cada aviso sale de un cálculo real que se le pasa ya hecho (cuotas, la
 * proyección, las tarjetas, las metas) y de una regla que se puede revisar: nada se adivina. El motor no sabe de la
 * base ni de cómo se envía: devuelve los avisos con datos estructurados (para una integración futura) y dos textos,
 * uno completo y otro sin cifras ni nombres para lo que sale de la app sin el permiso de «con detalle».
 */

export const ALERT_LEVELS = ['critical', 'warning', 'info', 'good'] as const;
export type AlertLevel = (typeof ALERT_LEVELS)[number];

export const ALERT_CODES = [
  'OVERDUE',
  'DUE_SOON',
  'NEGATIVE_BALANCE',
  'UNCONFIRMED_EXTRA_INCOME',
  'FORTNIGHT_DEFICIT',
  'PLAN_BELOW_MINIMUM',
  'CARD_USAGE',
  'HEALTH_LIMITS',
  'EXTRA_PAYMENT_TIP',
  'GOAL_BEHIND',
  'DEBT_ENDING',
  'CAPITAL_REDUCED',
  'DEBT_REMINDER',
  'TO_CONFIRM',
  'PLANNED_DUE',
] as const;
export type AlertCode = (typeof ALERT_CODES)[number];

/** Hasta cuántos días antes se puede pedir el aviso de un vencimiento. */
export const MAX_ALERT_DAYS = 30;
/** Hasta cuándo se mira la proyección para el saldo en rojo. */
export const ALERT_RED_DAYS = 90;
/** Desde cuántos días antes se avisa que una deuda termina. */
export const ALERT_ENDING_DAYS = 60;
/** El pago planeado por debajo del mínimo: se mira el próximo pago, hasta estos días. */
export const ALERT_BELOW_DAYS = 45;

export interface FinanceAlert {
  /** Estable mientras sea el mismo asunto: para ocultarlo y no repetir envíos. */
  key: string;
  code: AlertCode;
  level: AlertLevel;
  title: string;
  /** La frase completa, con cifras y nombres. */
  text: string;
  /** Sin cifras ni nombres: lo único que sale de la app si la persona no pidió el detalle. */
  privateText: string;
  /** A dónde lleva, dentro de /app/fernance. */
  link: string | null;
  /** La fecha de lo que avisa (vence, queda en rojo, termina…). */
  date: DateKey | null;
  /** Lo que hace que el aviso sea otro: si cambia, un aviso oculto vuelve a salir. */
  fingerprint: string;
  /** Los datos con que se armó (para revisar la regla o para una integración futura). */
  data: Record<string, string | number | boolean | null>;
}

/** Algo que hay que pagar: la cuota de un crédito o el pago de una tarjeta. */
export interface AlertDue {
  /** «credit:<id>» o «card:<id>». */
  ref: string;
  /** El id del crédito o de la cuenta de la tarjeta. */
  id: string;
  /** Un crédito, una tarjeta o una responsabilidad (arriendo, servicios, suscripciones…). */
  kind: 'credit' | 'card' | 'bill';
  name: string;
  dueDate: DateKey;
  amount: DecLike;
  currency?: string;
  /** Lo calculó FerFinance (el pago de una tarjeta sin extracto): el texto lo dice. */
  estimated?: boolean;
}

export interface AlertCash {
  firstRedDay: DateKey | null;
  lowest: { date: DateKey; balance: DecLike };
}

export interface AlertFacts {
  today: DateKey;
  /** Con cuántos días de anticipación avisar (1 a 30). */
  daysBefore: number;
  /** Lo que falta pagar (vencido o por vencer). */
  dues: AlertDue[];
  /** Deudas sin fecha fija a las que hoy toca recordar un abono. Sin decirlo, ninguna. */
  reminders?: {
    ref: string;
    id: string;
    name: string;
    /** Desde qué día se recuerda. */
    date: DateKey;
    owed: DecLike;
    suggested: DecLike | null;
    currency: string;
  }[];
  /**
   * Lo que ya tocaba (hoy o antes) y falta confirmar si pasó: los ingresos fijos y lo que mueves entre cuentas. Los gastos
   * van en `dues`. Sin decirlo, ninguno.
   */
  toConfirm?: {
    ref: string;
    id: string;
    kind: 'income' | 'transfer';
    name: string;
    date: DateKey;
    amount: DecLike;
    currency: string;
    estimated?: boolean;
  }[];
  /** Lo que planeaste pagar hoy (o antes) a una deuda y sigue sin registrar. Sin decirlo, ninguno. */
  plannedDue?: {
    ref: string;
    id: string;
    kind: 'credit' | 'card';
    name: string;
    /** La fecha límite del pago: la llave, porque el día planeado que ya pasó se corre a hoy. */
    due: DateKey;
    amount: DecLike;
    currency: string;
    estimated?: boolean;
  }[];
  /** Lo de esta quincena: lo que entra y lo que sale (lo real y lo proyectado), si se sabe. */
  fortnight: {
    from: DateKey;
    to: DateKey;
    income: DecLike;
    expense: DecLike;
  } | null;
  /** La proyección de la plata (los próximos 90 días). */
  cash: AlertCash | null;
  /** La misma proyección sin los ingresos extraordinarios que todavía no llegan. */
  cashWithoutExtra:
    (AlertCash & { extraTotal: DecLike; names: string[] }) | null;
  /** Abonos simulados con el motor: cuánto se ahorra y si la plata alcanza para hacerlo. */
  extraTips: {
    creditId: string;
    name: string;
    amount: DecLike;
    monthsSaved: number;
    interestSaved: DecLike;
    newEndDate: DateKey | null;
    affordable: boolean;
  }[];
  /** Deudas que terminan pronto y lo que liberan al mes. */
  ending: {
    ref: string;
    id: string;
    kind: 'credit' | 'card';
    name: string;
    payoffDate: DateKey;
    freedMonthly: DecLike;
  }[];
  /** Uso del cupo de las tarjetas (en %). */
  cards: {
    id: string;
    name: string;
    usedPct: DecLike;
    owed: DecLike;
    limit: DecLike;
  }[];
  cardAlertPct: DecLike;
  /** El capital que bajó este mes con los pagos registrados. */
  capitalReduced: { month: string; amount: DecLike } | null;
  /** El próximo pago planeado que es menor que lo que pide la deuda. */
  plannedBelow: {
    ref: string;
    id: string;
    kind: 'credit' | 'card';
    name: string;
    date: DateKey;
    planned: DecLike;
    required: DecLike;
    /** La moneda de la deuda (sin decirla, pesos). */
    currency?: string;
  }[];
  /** Los umbrales de salud financiera que se pasaron (los que escogió la persona). Sin decirlo, ninguno. */
  health?: {
    month: string;
    flags: HealthFlag[];
    load: string | null;
    loadLimit: DecLike;
    effort: string | null;
    effortLimit: DecLike;
    freeMoney: DecLike;
    freePct: string | null;
    freeLimit: DecLike;
    coverage: string | null;
    coverageLimit: DecLike;
  } | null;
  /** Metas atrasadas o vencidas. */
  goals: {
    id: string;
    name: string;
    status: 'BEHIND' | 'LATE';
    neededMonthly: DecLike | null;
    targetDate: DateKey | null;
  }[];
}

const LEVEL_ORDER: Record<AlertLevel, number> = {
  critical: 0,
  warning: 1,
  info: 2,
  good: 3,
};

/** FNV-1a de 32 bits en hexadecimal: una huella corta y estable (no es para seguridad). */
export function alertPrint(
  parts: (string | number | null | undefined)[],
): string {
  let h = 0x811c9dc5;
  const s = parts
    .map((p) => (p === null || p === undefined ? '' : String(p)))
    .join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** «Hoy», «Mañana» o «En 5 días». */
export function inDaysText(days: number): string {
  if (days <= 0) return 'Hoy';
  if (days === 1) return 'Mañana';
  return `En ${days} días`;
}

/** Del 1 al 15 o del 16 al fin de mes. */
function fortnightText(from: DateKey, to: DateKey): string {
  const end = longDateEs(to);
  return `del ${Number(from.slice(8, 10))} al ${end}`;
}

/** Un % con coma decimal y sin ceros de más: 85 → «85», 85.5 → «85,5». */
function pctText(v: DecLike): string {
  const d = dec(v).toDecimalPlaces(1);
  return d.isInteger() ? d.toFixed(0) : d.toFixed(1).replace('.', ',');
}

/** Dinero redondeado a miles para la huella: un cambio de centavos no vuelve a sacar un aviso oculto. */
const roundK = (v: DecLike) => dec(v).div(1000).toDecimalPlaces(0).toString();

function linkOf(kind: AlertDue['kind'], id: string, extra = ''): string {
  if (kind === 'bill') return `/responsibilities?pagar=${id}`;
  return kind === 'credit' ? `/credits/${id}${extra}` : `/cards/${id}`;
}

/** Recordar abonar a una deuda sin fecha fija: nunca está vencida ni pide un valor. */
function reminderAlert(
  r: NonNullable<AlertFacts['reminders']>[number],
): FinanceAlert {
  const owed = fmtMoney(r.owed, r.currency);
  const suggested =
    r.suggested === null ? null : minDec(dec(r.suggested), dec(r.owed));
  return {
    key: `remind:${r.ref}:${r.date}`,
    code: 'DEBT_REMINDER',
    level: 'info',
    title: `${r.name}: recuerda abonar`,
    text: suggested
      ? `Recuerda abonarle a ${r.name}: debes ${owed}. Habías pensado abonar ${fmtMoney(suggested, r.currency)}, pero puede ser lo que quieras.`
      : `Recuerda abonarle a ${r.name}: debes ${owed}. Puede ser lo que quieras.`,
    privateText: 'Recuerda abonar a una de tus deudas.',
    link: linkOf('credit', r.id, '?pagar=abono'),
    date: r.date,
    fingerprint: alertPrint(['DEBT_REMINDER', r.ref, r.date]),
    data: {
      ref: r.ref,
      date: r.date,
      owed: dec(r.owed).toFixed(2),
      suggested: suggested?.toFixed(2) ?? null,
    },
  };
}

/** Un ingreso (o un traslado) que ya tocaba: se pregunta si pasó. Nunca se da por hecho. */
function confirmAlerts(f: AlertFacts): FinanceAlert[] {
  const byRef = new Map<string, NonNullable<AlertFacts['toConfirm']>>();
  for (const c of f.toConfirm ?? []) {
    if (c.date > f.today) continue;
    byRef.set(c.ref, [...(byRef.get(c.ref) ?? []), c]);
  }
  return [...byRef].map(([ref, list]) => {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const first = sorted[0];
    const n = sorted.length;
    const income = first.kind === 'income';
    const total = sorted.reduce((s, c) => s.plus(c.amount), ZERO);
    const money = `${fmtMoney(total, first.currency)}${first.estimated ? ' (aproximado)' : ''}`;
    const when =
      first.date === f.today ? 'hoy' : `el ${longDateEs(first.date)}`;
    const rest = income
      ? 'Si ya llegó, márcalo como recibido. Si no, déjalo así: tu saldo todavía no lo cuenta.'
      : 'Si ya lo hiciste, márcalo. Si no, déjalo así.';
    return {
      key: `confirm:${ref}`,
      code: 'TO_CONFIRM',
      level: 'warning',
      title: income ? `¿Ya llegó ${first.name}?` : `¿Ya hiciste ${first.name}?`,
      text:
        n > 1
          ? `Tienes ${n} veces de ${first.name} sin marcar, la primera ${when}. En total, ${money}. ${rest}`
          : `${first.name} tocaba ${when}: ${money}. ${rest}`,
      privateText: income
        ? 'Tienes un ingreso por confirmar.'
        : 'Tienes una transferencia por confirmar.',
      link: `/plan?tab=fijos&confirmar=${first.id}`,
      date: first.date,
      fingerprint: alertPrint(['CONFIRM', ref, first.date, n]),
      data: {
        ref,
        kind: first.kind,
        count: n,
        oldest: first.date,
        total: total.toFixed(2),
      },
    };
  });
}

/** El día que planeaste pagarle a una deuda ya llegó y el pago no está registrado. */
function plannedAlert(
  p: NonNullable<AlertFacts['plannedDue']>[number],
): FinanceAlert {
  const money = `${fmtMoney(p.amount, p.currency)}${p.estimated ? ' (estimado)' : ''}`;
  return {
    key: `planned:${p.ref}:${p.due}`,
    code: 'PLANNED_DUE',
    level: 'warning',
    title: `${p.name}: ya toca el pago que planeaste`,
    text: `Planeaste pagarle ${money} a ${p.name} y ya es el día. Cuando lo pagues, regístralo. La fecha límite es el ${longDateEs(p.due)}.`,
    privateText: 'Ya es el día de un pago que planeaste.',
    link: linkOf(p.kind, p.id, '?pagar=cuota'),
    date: p.due,
    fingerprint: alertPrint(['PLANNED', p.ref, p.due, roundK(p.amount)]),
    data: { ref: p.ref, due: p.due, amount: dec(p.amount).toFixed(2) },
  };
}

/**
 * Lo que espera que la persona diga si ya pasó: un ingreso, un pago que ya tocaba o que se pasó. Si pidió que le
 * insistan, el resumen lo repite cada día hasta que lo marque.
 */
export function needsMark(a: FinanceAlert, today: DateKey): boolean {
  return (
    a.code === 'TO_CONFIRM' ||
    a.code === 'PLANNED_DUE' ||
    a.code === 'OVERDUE' ||
    (a.code === 'DUE_SOON' && a.date !== null && a.date <= today)
  );
}

/** Arma los avisos de hoy con los datos que se le pasan. No lee nada más ni cambia nada. */
export function buildAlerts(f: AlertFacts): FinanceAlert[] {
  const out: FinanceAlert[] = [];
  const daysBefore = Math.min(
    Math.max(Math.trunc(f.daysBefore) || 1, 1),
    MAX_ALERT_DAYS,
  );

  // Cuotas y pagos: uno por deuda (lo vencido junto, y el próximo vencimiento).
  const byRef = new Map<string, AlertDue[]>();
  for (const d of f.dues) {
    const list = byRef.get(d.ref) ?? [];
    list.push(d);
    byRef.set(d.ref, list);
  }
  for (const [ref, list] of byRef) {
    const sorted = [...list].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const late = sorted.filter((d) => d.dueDate < f.today);
    const first = sorted[0];
    const cur = first.currency ?? 'COP';
    const bill = first.kind === 'bill';
    const approx = (d: AlertDue) =>
      d.estimated ? (d.kind === 'bill' ? ' (aproximado)' : ' (estimado)') : '';
    if (late.length) {
      const total = late.reduce((s, d) => s.plus(d.amount), ZERO);
      const oldest = late[0];
      const days = daysBetween(oldest.dueDate, f.today);
      out.push({
        key: `overdue:${ref}`,
        code: 'OVERDUE',
        level: 'critical',
        title: bill
          ? late.length > 1
            ? `${first.name}: ${late.length} pagos sin marcar`
            : `${first.name}: se pasó la fecha`
          : late.length > 1
            ? `${first.name}: ${late.length} cuotas vencidas`
            : `${first.name}: vencida`,
        text: bill
          ? late.length > 1
            ? `Tienes ${late.length} pagos de ${first.name} sin marcar: el más antiguo era el ${longDateEs(oldest.dueDate)} (hace ${plural(days, 'día', 'días')}). En total, ${fmtMoney(total, cur)}${approx(first)}. Si ya los pagaste, márcalos como pagados.`
            : `Se pasó la fecha de ${first.name}: era el ${longDateEs(oldest.dueDate)} (hace ${plural(days, 'día', 'días')}): ${fmtMoney(total, cur)}${approx(first)}. Si ya lo pagaste, márcalo como pagado.`
          : late.length > 1
            ? `Tienes ${late.length} cuotas vencidas de ${first.name}: la más antigua venció el ${longDateEs(oldest.dueDate)} (hace ${plural(days, 'día', 'días')}). En total, ${fmtMoney(total, cur)}.`
            : `${first.kind === 'card' ? `El pago de tu tarjeta ${first.name}` : `La cuota de ${first.name}`} venció el ${longDateEs(oldest.dueDate)} (hace ${plural(days, 'día', 'días')}): ${fmtMoney(total, cur)}.`,
        privateText:
          late.length > 1
            ? 'Tienes pagos vencidos.'
            : 'Tienes un pago vencido.',
        link: linkOf(first.kind, first.id, '?pagar=cuota'),
        date: oldest.dueDate,
        fingerprint: alertPrint([
          'OVERDUE',
          ref,
          oldest.dueDate,
          late.length,
          roundK(total),
        ]),
        data: {
          ref,
          kind: first.kind,
          count: late.length,
          oldest: oldest.dueDate,
          total: total.toFixed(2),
          days,
        },
      });
    }
    const next = sorted.find((d) => d.dueDate >= f.today);
    if (next) {
      const days = daysBetween(f.today, next.dueDate);
      if (days <= daysBefore) {
        const subject =
          next.kind === 'card'
            ? `el pago de tu tarjeta ${next.name}`
            : next.kind === 'bill'
              ? `el pago de ${next.name}`
              : `tu crédito ${next.name}`;
        const when = inDaysText(days);
        out.push({
          key: `due:${ref}:${next.dueDate}`,
          code: 'DUE_SOON',
          level: days <= 1 ? 'warning' : 'info',
          title: `${next.name}: vence ${days <= 1 ? when.toLowerCase() : `en ${plural(days, 'día', 'días')}`}`,
          // Con «(estimado)» o «(aproximado)», la fecha va antes para no juntar dos paréntesis.
          text: approx(next)
            ? `${when} (${longDateEs(next.dueDate)}) vence ${subject}: ${fmtMoney(next.amount, cur)}${approx(next)}.`
            : `${when} vence ${subject}: ${fmtMoney(next.amount, cur)} (${longDateEs(next.dueDate)}).`,
          privateText:
            days <= 0
              ? 'Hoy vence un pago.'
              : days === 1
                ? 'Mañana vence un pago.'
                : 'Pronto vence un pago.',
          link: linkOf(next.kind, next.id, '?pagar=cuota'),
          date: next.dueDate,
          fingerprint: alertPrint([
            'DUE_SOON',
            ref,
            next.dueDate,
            dec(next.amount).toFixed(2),
          ]),
          data: {
            ref,
            kind: next.kind,
            dueDate: next.dueDate,
            amount: dec(next.amount).toFixed(2),
            days,
            estimated: !!next.estimated,
          },
        });
      }
    }
  }

  for (const r of f.reminders ?? []) out.push(reminderAlert(r));

  out.push(...confirmAlerts(f));
  // Lo planeado para hoy: si la misma deuda ya vence hoy o está vencida, basta con ese aviso. Si vence después, sobra
  // el «vence en N días».
  for (const p of f.plannedDue ?? []) {
    if (!dec(p.amount).gt(0)) continue;
    const same = f.dues.filter((d) => d.ref === p.ref);
    if (same.some((d) => d.dueDate <= f.today)) continue;
    const soon = out.findIndex(
      (a) => a.code === 'DUE_SOON' && a.data.ref === p.ref,
    );
    if (soon >= 0) out.splice(soon, 1);
    out.push(plannedAlert(p));
  }

  // El saldo proyectado en rojo (los próximos 90 días).
  const red = f.cash?.firstRedDay ?? null;
  if (f.cash && red && daysBetween(f.today, red) <= ALERT_RED_DAYS) {
    const days = daysBetween(f.today, red);
    out.push({
      key: 'red',
      code: 'NEGATIVE_BALANCE',
      level: days <= 30 ? 'critical' : 'warning',
      title: 'Tu saldo quedaría en rojo',
      text: `Tu saldo proyectado será negativo el próximo ${longDateEs(red)}. El día más bajo queda en ${fmtMoney(f.cash.lowest.balance)} (${longDateEs(f.cash.lowest.date)}).`,
      privateText: 'Tu saldo proyectado quedaría en rojo.',
      link: '/plan?tab=proyeccion',
      date: red,
      fingerprint: alertPrint(['RED', red.slice(0, 7)]),
      data: {
        firstRedDay: red,
        lowest: dec(f.cash.lowest.balance).toFixed(2),
        lowestDate: f.cash.lowest.date,
        days,
      },
    });
  }

  // El plan depende de un ingreso extraordinario que todavía no llega.
  const w = f.cashWithoutExtra;
  if (w && w.firstRedDay && dec(w.extraTotal).gt(0)) {
    const redWith = f.cash?.firstRedDay ?? null;
    if (!redWith || w.firstRedDay < redWith) {
      const names = w.names.length
        ? w.names.slice(0, 3).join(', ')
        : 'un ingreso extraordinario';
      out.push({
        key: 'extra-income',
        code: 'UNCONFIRMED_EXTRA_INCOME',
        level: 'warning',
        title: 'Tu plan cuenta con un ingreso que no ha llegado',
        text: `Tu plan actual depende de ${names} (${fmtMoney(w.extraTotal)}), que todavía no está confirmado. Sin eso, tu saldo quedaría en rojo el ${longDateEs(w.firstRedDay)}.`,
        privateText: 'Tu plan depende de un ingreso que todavía no llega.',
        link: '/plan?tab=proyeccion',
        date: w.firstRedDay,
        fingerprint: alertPrint([
          'EXTRA',
          w.firstRedDay.slice(0, 7),
          w.names.join(','),
          roundK(w.extraTotal),
        ]),
        data: {
          firstRedDay: w.firstRedDay,
          extraTotal: dec(w.extraTotal).toFixed(2),
          names: w.names.join(', '),
        },
      });
    }
  }

  // Esta quincena sale más de lo que entra.
  const q = f.fortnight;
  if (q && dec(q.expense).gt(q.income)) {
    const diff = dec(q.expense).minus(q.income);
    out.push({
      key: `fortnight:${q.from}`,
      code: 'FORTNIGHT_DEFICIT',
      level: 'warning',
      title: 'Esta quincena sale más de lo que entra',
      text: `Esta quincena (${fortnightText(q.from, q.to)}) tienes presupuestados más gastos (${fmtMoney(q.expense)}) que ingresos (${fmtMoney(q.income)}): faltan ${fmtMoney(diff)}.`,
      privateText:
        'Esta quincena tienes presupuestados más gastos que ingresos.',
      link: '/plan?tab=calendario',
      date: q.to,
      fingerprint: alertPrint(['FORTNIGHT', q.from, roundK(diff)]),
      data: {
        from: q.from,
        to: q.to,
        income: dec(q.income).toFixed(2),
        expense: dec(q.expense).toFixed(2),
        missing: diff.toFixed(2),
      },
    });
  }

  // El pago planeado no alcanza para lo que pide la deuda.
  for (const b of f.plannedBelow) {
    if (b.date < f.today || daysBetween(f.today, b.date) > ALERT_BELOW_DAYS)
      continue;
    if (!dec(b.planned).gt(0) || !dec(b.planned).lt(b.required)) continue;
    out.push({
      key: `below:${b.ref}:${b.date}`,
      code: 'PLAN_BELOW_MINIMUM',
      level: 'warning',
      title: `${b.name}: pago planeado bajo`,
      text: `El pago presupuestado de ${b.name} (${fmtMoney(b.planned, b.currency ?? 'COP')}) es inferior al mínimo (${fmtMoney(b.required, b.currency ?? 'COP')}) del ${longDateEs(b.date)}.`,
      privateText: 'Un pago presupuestado es menor que el mínimo.',
      link:
        b.kind === 'credit' ? `/credits/${b.id}?tab=plan` : '/plan?tab=planes',
      date: b.date,
      fingerprint: alertPrint([
        'BELOW',
        b.ref,
        b.date,
        dec(b.planned).toFixed(2),
        dec(b.required).toFixed(2),
      ]),
      data: {
        ref: b.ref,
        date: b.date,
        planned: dec(b.planned).toFixed(2),
        required: dec(b.required).toFixed(2),
      },
    });
  }

  // Tarjetas cerca del límite.
  const alertPct = dec(f.cardAlertPct);
  for (const c of f.cards) {
    const used = dec(c.usedPct);
    if (used.lt(alertPct)) continue;
    const band = used.div(5).floor().times(5).toString();
    out.push({
      key: `card:${c.id}`,
      code: 'CARD_USAGE',
      level: used.gte(100) ? 'critical' : 'warning',
      title: `${c.name}: ${pctText(used)} % del cupo`,
      text: `Tu tarjeta ${c.name} está utilizando el ${pctText(used)} % del cupo disponible (${fmtMoney(c.owed)} de ${fmtMoney(c.limit)}).`,
      privateText: 'Una tarjeta está cerca del límite de su cupo.',
      link: `/cards/${c.id}`,
      date: null,
      fingerprint: alertPrint(['CARD', c.id, band]),
      data: {
        id: c.id,
        usedPct: used.toFixed(2),
        owed: dec(c.owed).toFixed(2),
        limit: dec(c.limit).toFixed(2),
        alertPct: alertPct.toFixed(2),
      },
    });
  }

  // El abono que más rinde (calculado con el motor y solo si la plata alcanza).
  const tip = [...f.extraTips]
    .filter((t) => t.affordable && t.monthsSaved >= 1 && dec(t.amount).gt(0))
    .sort(
      (a, b) =>
        b.monthsSaved - a.monthsSaved ||
        dec(b.interestSaved).comparedTo(a.interestSaved) ||
        a.creditId.localeCompare(b.creditId),
    )[0];
  if (tip) {
    out.push({
      key: `tip:${tip.creditId}`,
      code: 'EXTRA_PAYMENT_TIP',
      level: 'info',
      title: `Un abono a ${tip.name}`,
      text: `Si abonas ${fmtMoney(tip.amount)} adicionales a ${tip.name}, terminarías ${plural(tip.monthsSaved, 'mes', 'meses')} antes y te ahorrarías ${fmtMoney(tip.interestSaved)} de intereses (estimado).`,
      privateText: 'Hay un abono que te haría terminar antes un crédito.',
      link: `/credits/${tip.creditId}?tab=abono`,
      date: tip.newEndDate,
      fingerprint: alertPrint([
        'TIP',
        tip.creditId,
        roundK(tip.amount),
        tip.monthsSaved,
      ]),
      data: {
        creditId: tip.creditId,
        amount: dec(tip.amount).toFixed(2),
        monthsSaved: tip.monthsSaved,
        interestSaved: dec(tip.interestSaved).toFixed(2),
        newEndDate: tip.newEndDate,
      },
    });
  }

  // La salud financiera frente a los umbrales que escogió la persona (un solo aviso con lo que se pasó).
  const h = f.health;
  if (h && h.flags.length) {
    const say: Record<HealthFlag, string> = {
      LOAD: `tus cuotas obligatorias se llevan el ${pctText(h.load ?? 0)} % de tus ingresos (tu límite es ${pctText(h.loadLimit)} %)`,
      EFFORT: `lo que planeas pagar a las deudas es el ${pctText(h.effort ?? 0)} % de tus ingresos (tu límite es ${pctText(h.effortLimit)} %)`,
      FREE: dec(h.freeMoney).lt(0)
        ? `te faltarían ${fmtMoney(dec(h.freeMoney).neg())} para cubrir el mes`
        : `tu dinero libre es el ${pctText(h.freePct ?? 0)} % de tus ingresos (quieres al menos ${pctText(h.freeLimit)} %)`,
      COVERAGE: `tu dinero líquido cubre ${pctText(h.coverage ?? 0)} meses de obligaciones (quieres al menos ${pctText(h.coverageLimit)})`,
    };
    const parts = h.flags.map((k) => say[k]);
    const text =
      parts.length > 1
        ? `${parts.slice(0, -1).join('; ')}, y ${parts.at(-1)}`
        : parts[0];
    out.push({
      key: 'health',
      code: 'HEALTH_LIMITS',
      level: 'warning',
      title: 'Tu salud financiera pasó tus límites',
      text: `El próximo mes ${text}. Es un estimado con tus fijos y tus planes de hoy.`,
      privateText: 'Tu salud financiera pasó un límite de los que escogiste.',
      link: '/plan?tab=salud',
      date: null,
      // Vuelve a salir si cambia lo que se pasó, no por cada peso.
      fingerprint: alertPrint(['HEALTH', ...h.flags]),
      data: { month: h.month, flags: h.flags.join(', ') },
    });
  }

  // Metas atrasadas.
  for (const g of f.goals) {
    const late = g.status === 'LATE';
    out.push({
      key: `goal:${g.id}`,
      code: 'GOAL_BEHIND',
      level: late ? 'warning' : 'info',
      title: `Meta: ${g.name}`,
      text: late
        ? `La fecha de tu meta ${g.name}${g.targetDate ? ` (${longDateEs(g.targetDate)})` : ''} ya pasó y todavía no llegas.`
        : g.neededMonthly !== null && g.targetDate
          ? `Tu meta ${g.name} va atrasada: para llegar el ${longDateEs(g.targetDate)} necesitas ${fmtMoney(g.neededMonthly)} al mes.`
          : `Tu meta ${g.name} va atrasada.`,
      privateText: late
        ? 'Una meta ya pasó su fecha.'
        : 'Una meta va atrasada.',
      link: '/plan?tab=metas',
      date: g.targetDate,
      fingerprint: alertPrint([
        'GOAL',
        g.id,
        g.status,
        g.neededMonthly === null ? null : roundK(g.neededMonthly),
      ]),
      data: {
        id: g.id,
        status: g.status,
        neededMonthly:
          g.neededMonthly === null ? null : dec(g.neededMonthly).toFixed(2),
        targetDate: g.targetDate,
      },
    });
  }

  // Deudas que terminan pronto: lo que recuperas.
  for (const e of f.ending) {
    if (
      e.payoffDate < f.today ||
      daysBetween(f.today, e.payoffDate) > ALERT_ENDING_DAYS
    )
      continue;
    if (!dec(e.freedMonthly).gt(0)) continue;
    out.push({
      key: `ending:${e.ref}`,
      code: 'DEBT_ENDING',
      level: 'good',
      title: `${e.name} termina pronto`,
      text: `Al finalizar ${e.name} (${longDateEs(e.payoffDate)}) recuperarás ${fmtMoney(e.freedMonthly)} mensuales.`,
      privateText: 'Una de tus deudas termina pronto.',
      link: linkOf(e.kind, e.id),
      date: e.payoffDate,
      fingerprint: alertPrint([
        'ENDING',
        e.ref,
        e.payoffDate.slice(0, 7),
        roundK(e.freedMonthly),
      ]),
      data: {
        ref: e.ref,
        payoffDate: e.payoffDate,
        freedMonthly: dec(e.freedMonthly).toFixed(2),
      },
    });
  }

  // Lo que bajó el capital este mes.
  const cap = f.capitalReduced;
  if (cap && dec(cap.amount).gt(0)) {
    out.push({
      key: `capital:${cap.month}`,
      code: 'CAPITAL_REDUCED',
      level: 'good',
      title: 'Bajaste tu deuda este mes',
      text: `Este mes has reducido tu capital pendiente en ${fmtMoney(maxDec(dec(cap.amount), ZERO))}.`,
      privateText: 'Este mes bajaste tu deuda.',
      link: '/credits',
      date: null,
      fingerprint: alertPrint(['CAPITAL', cap.month, roundK(cap.amount)]),
      data: { month: cap.month, amount: dec(cap.amount).toFixed(2) },
    });
  }

  return out.sort(
    (a, b) =>
      LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
      (a.date ?? '9999').localeCompare(b.date ?? '9999') ||
      a.key.localeCompare(b.key),
  );
}

/** Lo que va por fuera (push, correo o WhatsApp): solo lo que pide atención; lo bueno se queda en la app. */
export function alertsForDigest(alerts: FinanceAlert[]): FinanceAlert[] {
  return alerts.filter((a) => a.level !== 'good');
}

/**
 * El mensaje del resumen. Sin `detail`, ni cifras ni nombres: «Tienes 3 avisos nuevos en FerFinance». Con `detail`
 * (la persona lo pidió), el texto de cada aviso. Con `today` (pidió que le insistan), lo que falta marcar se cuenta
 * aparte: puede no ser nuevo.
 */
export function alertDigest(
  alerts: FinanceAlert[],
  opts: { detail: boolean; today?: DateKey },
): { title: string; body: string; lines: string[] } {
  const n = alerts.length;
  const urgent = alerts.filter((a) => a.level === 'critical').length;
  const { today } = opts;
  const marks = today ? alerts.filter((a) => needsMark(a, today)).length : 0;
  const parts = [
    ...(marks ? [`${plural(marks, 'cosa', 'cosas')} por marcar`] : []),
    ...(n > marks ? [plural(n - marks, 'aviso nuevo', 'avisos nuevos')] : []),
  ];
  const head = `Tienes ${parts.join(' y ')} en FerFinance.`;
  const urgentText = urgent
    ? ` ${urgent === 1 ? 'Uno es urgente.' : `${urgent} son urgentes.`}`
    : '';
  if (!opts.detail)
    return {
      title: 'FerFinance',
      body: `${head}${urgentText} Ábrelos en la app para ver el detalle.`,
      lines: alerts.map((a) => a.privateText),
    };
  return {
    title: n === 1 ? 'FerFinance: 1 aviso' : `FerFinance: ${n} avisos`,
    body: n === 1 ? alerts[0].text : `${head}${urgentText}`,
    lines: alerts.map((a) => a.text),
  };
}
