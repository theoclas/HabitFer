import type { serializeCredit } from './fernance-credits.service';
import { roundMoney } from './fernance.utils';

/**
 * Indicadores de los créditos y «Tu camino hacia una vida sin deudas». Puro: recibe los créditos ya serializados y,
 * desde la fase 3, la proyección de los planes (créditos y tarjetas). La fecha sin deudas solo se afirma cuando no
 * falta información; si falta, dice qué.
 */

export type OverviewCredit = ReturnType<typeof serializeCredit>;
export type OverviewCard = {
  id: string;
  name: string;
  /** El saldo de la cuenta (negativo = se debe), en la moneda de la tarjeta. */
  balance: number;
  currency?: string;
  /** Lo que se debe en pesos (con la tasa de referencia si es de otra moneda); null = falta la tasa. */
  baseDebt?: number | null;
};
/** Una deuda proyectada con su plan (o con lo que pide el contrato): «credit:<id>» o «card:<id>». */
export type OverviewPlan = {
  key: string;
  payoffDate: string | null;
  /** Lo que queda libre cada mes al terminarla (en la moneda de la deuda). */
  freedMonthly: number | null;
  hasPlan: boolean;
};

/** Qué parte de la deuda es tuya: toda (propia), la tuya (compartida) o nada (de alguien a quien ayudas). */
export function ownShare(c: Pick<OverviewCredit, 'ownership' | 'ownSharePct'>) {
  if (c.ownership === 'THIRD_PARTY') return 0;
  if (c.ownership === 'SHARED') return (c.ownSharePct ?? 50) / 100;
  return 1;
}

const lastPendingDate = (c: OverviewCredit) => {
  let last: string | null = null;
  for (const i of c.installments)
    if (i.status === 'PENDING' && (!last || i.dueDate > last)) last = i.dueDate;
  return last;
};

export function buildCreditsOverview(
  credits: OverviewCredit[],
  todayKey: string,
  cards: OverviewCard[],
  /** Con la proyección de los planes, las fechas salen de ahí y las tarjetas con un pago planeado ya cuentan. */
  plans?: OverviewPlan[],
  /**
   * Pesos por cada unidad de otra moneda (la tasa de referencia más reciente); null = falta. Sin esto, un crédito en
   * otra moneda no se suma con los de pesos (se nombra en `pendingReasons`).
   */
  rateOf?: (currency: string) => number | null,
) {
  const planOf = new Map((plans ?? []).map((p) => [p.key, p]));
  const month = todayKey.slice(0, 7);
  const allActive = credits.filter((c) => c.status === 'ACTIVE');
  // Lo de otra moneda se pasa a pesos; si falta la tasa, no se suma (nunca se mezclan monedas).
  const factorOf = (c: OverviewCredit) => {
    const cur = c.currency ?? 'COP';
    if (cur === 'COP') return 1;
    return rateOf ? rateOf(cur) : null;
  };
  const active = allActive.filter((c) => factorOf(c) !== null);
  const creditsWithoutRate = allActive.filter((c) => factorOf(c) === null);
  const converted = active.some((c) => (c.currency ?? 'COP') !== 'COP');
  const finished = credits.filter((c) => c.status === 'PAID_OFF');

  let pendingTotal = 0;
  let ownPending = 0;
  let othersPending = 0;
  let principalOutstanding = 0;
  let financialCount = 0;
  let monthTotal = 0;
  let monthPaid = 0;
  let monthPending = 0;
  let monthInterest = 0;
  let overdueCount = 0;
  let overdueTotal = 0;
  let nextDue: {
    creditId: string;
    name: string;
    dueDate: string;
    amount: number;
    /** La cuota del próximo vencimiento va en la moneda del crédito. */
    currency: string;
    daysLate: number;
  } | null = null;

  for (const c of active) {
    const share = ownShare(c);
    const k = factorOf(c) ?? 1;
    pendingTotal += c.pendingTotal * k;
    ownPending += c.pendingTotal * k * share;
    othersPending += c.pendingTotal * k * (1 - share);
    overdueCount += c.overdueCount;
    overdueTotal += c.overdueTotal * k;
    if (c.mode === 'FINANCIAL' && c.principalOutstanding !== null) {
      financialCount++;
      principalOutstanding += c.principalOutstanding * k;
    }
    for (const i of c.installments) {
      if (!i.dueDate.startsWith(month)) continue;
      if (i.status === 'PAID') {
        monthTotal += i.amount * k;
        monthPaid += (i.paidAmount ?? i.amount) * k;
      } else if (i.status === 'PENDING') {
        monthTotal += i.amount * k;
        monthPending += i.amount * k;
      }
      monthInterest += (i.interestPart ?? 0) * k;
    }
    if (c.nextDue && (!nextDue || c.nextDue.dueDate < nextDue.dueDate))
      nextDue = {
        creditId: c.id,
        name: c.name,
        dueDate: c.nextDue.dueDate,
        amount: c.nextDue.amount,
        currency: c.currency ?? 'COP',
        daysLate: c.nextDue.daysLate,
      };
  }

  // «Tu camino»: solo las deudas tuyas (propias y tu parte de las compartidas). Con plan, su fecha y su pago salen
  // de la proyección (que también tiene en cuenta lo que piensas pagar cada mes).
  const own: {
    id: string;
    kind: 'credit' | 'card';
    name: string;
    endDate: string | null;
    monthly: number;
    pending: number;
    financial: boolean;
    hasPlan: boolean;
  }[] = active
    .filter((c) => ownShare(c) > 0)
    .map((c) => {
      const p = planOf.get(`credit:${c.id}`);
      return {
        id: c.id,
        kind: 'credit' as const,
        name: c.name,
        endDate: p?.payoffDate ?? lastPendingDate(c),
        monthly: roundMoney(
          (p?.freedMonthly ?? c.installmentAmount) *
            ownShare(c) *
            (factorOf(c) ?? 1),
        ),
        pending: roundMoney(c.pendingTotal * ownShare(c) * (factorOf(c) ?? 1)),
        financial: c.mode === 'FINANCIAL',
        hasPlan: p?.hasPlan ?? false,
      };
    });
  const withoutInfo = own.filter((c) => !c.financial);
  const cardsWithDebt = cards.filter((c) => c.balance < 0);
  // Una tarjeta cuenta cuando se sabe cómo la pagas (un pago planeado, un plan o un extracto) y su valor en pesos.
  const cardsCounted: typeof cardsWithDebt = [];
  const cardsWithoutPlan: typeof cardsWithDebt = [];
  const cardsWithoutRate: typeof cardsWithDebt = [];
  if (plans)
    for (const c of cardsWithDebt) {
      const p = planOf.get(`card:${c.id}`);
      const debt = c.baseDebt === undefined ? -c.balance : c.baseDebt;
      if (debt === null) cardsWithoutRate.push(c);
      else if (!p?.payoffDate) cardsWithoutPlan.push(c);
      else {
        cardsCounted.push(c);
        const toBase = -c.balance > 0 ? debt / -c.balance : 1;
        own.push({
          id: c.id,
          kind: 'card',
          name: c.name,
          endDate: p.payoffDate,
          monthly: roundMoney((p.freedMonthly ?? 0) * toBase),
          pending: roundMoney(debt),
          financial: true,
          hasPlan: p.hasPlan,
        });
      }
    }
  own.sort((a, b) => (a.endDate ?? '9999').localeCompare(b.endDate ?? '9999'));
  const pendingReasons: string[] = [];
  if (withoutInfo.length)
    pendingReasons.push(
      withoutInfo.length === 1
        ? `Falta la información financiera de «${withoutInfo[0].name}» (tasa y saldo).`
        : `Falta la información financiera de ${withoutInfo.length} créditos (tasa y saldo).`,
    );
  if (!plans && cardsWithDebt.length)
    pendingReasons.push(
      cardsWithDebt.length === 1
        ? `La tarjeta «${cardsWithDebt[0].name}» tiene saldo por pagar y todavía no se cuenta aquí.`
        : `${cardsWithDebt.length} tarjetas tienen saldo por pagar y todavía no se cuentan aquí.`,
    );
  if (cardsWithoutPlan.length)
    pendingReasons.push(
      cardsWithoutPlan.length === 1
        ? `Falta saber cuánto le pagas a «${cardsWithoutPlan[0].name}» cada mes: escribe tu pago planeado o hazle un plan.`
        : `Falta saber cuánto les pagas cada mes a ${cardsWithoutPlan.length} tarjetas: escribe tu pago planeado o hazles un plan.`,
    );
  for (const c of cardsWithoutRate)
    pendingReasons.push(
      `Falta la tasa de cambio de ${c.currency ?? 'la moneda'} para sumar «${c.name}».`,
    );
  for (const c of creditsWithoutRate)
    pendingReasons.push(
      `Falta la tasa de cambio de ${c.currency ?? 'la moneda'} para sumar «${c.name}».`,
    );
  const scheduledEnd = own.reduce<string | null>(
    (max, c) => (c.endDate && (!max || c.endDate > max) ? c.endDate : max),
    null,
  );
  const next = own.find((c) => c.endDate) ?? null;

  return {
    today: todayKey,
    /** Los valores van en pesos; lo de otra moneda, con la tasa de referencia más reciente (estimado). */
    currency: 'COP',
    converted,
    withoutRate: creditsWithoutRate.map((c) => ({
      id: c.id,
      name: c.name,
      currency: c.currency ?? 'COP',
    })),
    counts: {
      active: allActive.length,
      finished: finished.length,
      financial: financialCount,
      withoutInfo: allActive.filter((c) => c.mode !== 'FINANCIAL').length,
    },
    pendingTotal: roundMoney(pendingTotal),
    ownPending: roundMoney(ownPending),
    othersPending: roundMoney(othersPending),
    /** Capital pendiente de los créditos con información financiera (los demás no lo dicen). */
    principalOutstanding: roundMoney(principalOutstanding),
    month: {
      key: month,
      total: roundMoney(monthTotal),
      paid: roundMoney(monthPaid),
      pending: roundMoney(monthPending),
      interest: roundMoney(monthInterest),
    },
    overdue: { count: overdueCount, total: roundMoney(overdueTotal) },
    nextDue,
    path: {
      currentDebt: roundMoney(own.reduce((s, c) => s + c.pending, 0)),
      monthlyCommitted: roundMoney(own.reduce((s, c) => s + c.monthly, 0)),
      nextToFinish: next
        ? {
            creditId: next.id,
            kind: next.kind,
            name: next.name,
            endDate: next.endDate,
            freedMonthly: next.monthly,
          }
        : null,
      /** El día de la última cuota anotada de tus deudas. */
      scheduledEndDate: scheduledEnd,
      /** La fecha sin deudas, solo si no falta información; si falta, `pendingReasons` dice qué. */
      debtFreeDate: pendingReasons.length ? null : scheduledEnd,
      pendingReasons,
      timeline: own
        .filter((c) => c.endDate)
        .map((c) => ({
          creditId: c.id,
          kind: c.kind,
          name: c.name,
          endDate: c.endDate,
          freedMonthly: c.monthly,
          hasPlan: c.hasPlan,
        })),
      cards: cardsWithDebt.map((c) => ({
        id: c.id,
        name: c.name,
        balance: roundMoney(c.balance),
        currency: c.currency ?? 'COP',
        counted: cardsCounted.includes(c),
        payoffDate: planOf.get(`card:${c.id}`)?.payoffDate ?? null,
      })),
      /** Con la proyección de los planes (fase 3): tarjetas con pago planeado y abonos ya cuentan. */
      withPlans: !!plans,
    },
  };
}
