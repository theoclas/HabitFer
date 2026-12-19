import type { serializeCredit } from './fernance-credits.service';
import { roundMoney } from './fernance.utils';

/**
 * Indicadores de los créditos y «Tu camino hacia una vida sin deudas» (versión inicial). Puro: recibe los créditos
 * ya serializados. La fecha sin deudas solo se afirma cuando no falta información; si falta, dice qué.
 */

export type OverviewCredit = ReturnType<typeof serializeCredit>;
export type OverviewCard = { id: string; name: string; balance: number };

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
) {
  const month = todayKey.slice(0, 7);
  const active = credits.filter((c) => c.status === 'ACTIVE');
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
    daysLate: number;
  } | null = null;

  for (const c of active) {
    const share = ownShare(c);
    pendingTotal += c.pendingTotal;
    ownPending += c.pendingTotal * share;
    othersPending += c.pendingTotal * (1 - share);
    overdueCount += c.overdueCount;
    overdueTotal += c.overdueTotal;
    if (c.mode === 'FINANCIAL' && c.principalOutstanding !== null) {
      financialCount++;
      principalOutstanding += c.principalOutstanding;
    }
    for (const i of c.installments) {
      if (!i.dueDate.startsWith(month)) continue;
      if (i.status === 'PAID') {
        monthTotal += i.amount;
        monthPaid += i.paidAmount ?? i.amount;
      } else if (i.status === 'PENDING') {
        monthTotal += i.amount;
        monthPending += i.amount;
      }
      monthInterest += i.interestPart ?? 0;
    }
    if (c.nextDue && (!nextDue || c.nextDue.dueDate < nextDue.dueDate))
      nextDue = {
        creditId: c.id,
        name: c.name,
        dueDate: c.nextDue.dueDate,
        amount: c.nextDue.amount,
        daysLate: c.nextDue.daysLate,
      };
  }

  // «Tu camino»: solo las deudas tuyas (propias y tu parte de las compartidas).
  const own = active
    .filter((c) => ownShare(c) > 0)
    .map((c) => ({
      id: c.id,
      name: c.name,
      endDate: lastPendingDate(c),
      monthly: roundMoney(c.installmentAmount * ownShare(c)),
      pending: roundMoney(c.pendingTotal * ownShare(c)),
      financial: c.mode === 'FINANCIAL',
    }))
    .sort((a, b) => (a.endDate ?? '9999').localeCompare(b.endDate ?? '9999'));
  const withoutInfo = own.filter((c) => !c.financial);
  const cardsWithDebt = cards.filter((c) => c.balance < 0);
  const pendingReasons: string[] = [];
  if (withoutInfo.length)
    pendingReasons.push(
      withoutInfo.length === 1
        ? `Falta la información financiera de «${withoutInfo[0].name}» (tasa y saldo).`
        : `Falta la información financiera de ${withoutInfo.length} créditos (tasa y saldo).`,
    );
  if (cardsWithDebt.length)
    pendingReasons.push(
      cardsWithDebt.length === 1
        ? `La tarjeta «${cardsWithDebt[0].name}» tiene saldo por pagar y todavía no se cuenta aquí.`
        : `${cardsWithDebt.length} tarjetas tienen saldo por pagar y todavía no se cuentan aquí.`,
    );
  const scheduledEnd = own.reduce<string | null>(
    (max, c) => (c.endDate && (!max || c.endDate > max) ? c.endDate : max),
    null,
  );
  const next = own.find((c) => c.endDate) ?? null;

  return {
    today: todayKey,
    counts: {
      active: active.length,
      finished: finished.length,
      financial: financialCount,
      withoutInfo: active.filter((c) => c.mode !== 'FINANCIAL').length,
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
          name: c.name,
          endDate: c.endDate,
          freedMonthly: c.monthly,
        })),
      cards: cardsWithDebt.map((c) => ({
        id: c.id,
        name: c.name,
        balance: roundMoney(c.balance),
      })),
    },
  };
}
