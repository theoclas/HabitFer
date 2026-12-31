import {
  dec,
  ZERO,
  type Dec,
  type FreedKind,
  type MonthlyCommitment,
} from './engine';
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
  /** De dónde sale lo que se libera: la cuota del contrato, lo que presupuestas, o nada al mes (pago único). */
  freedKind?: FreedKind | null;
  /** Otra deuda que se lleva lo que se libera con un paso «al terminar…» (entonces no queda libre). */
  redirectedTo?: string | null;
  hasPlan: boolean;
};

/** El compromiso con las deudas de este mes y del siguiente (motor: monthly-commitment). */
export type OverviewCommitment = {
  current: MonthlyCommitment;
  next: MonthlyCommitment;
};

/**
 * La posición de un crédito hoy, en su moneda (auditoría, sección 3). Con tabla: lo que se debe hoy (lo que pide
 * «Cancelar todo») por concepto y lo que falta según el contrato. Sin tabla (SIMPLE): solo lo que falta de las cuotas.
 * Sin fecha fija (OPEN): lo que se debe es todo capital.
 */
export type CreditPositionOut = {
  kind: 'FINANCIAL' | 'SIMPLE' | 'OPEN';
  /** Desde qué día cuenta «Cancelar todo» (hoy o la fecha de una cuota ya empezada a pagar). */
  payoffDate: string | null;
  principal: number | null;
  /** Intereses corrientes causados sin pagar. */
  interest: number | null;
  insurance: number | null;
  fees: number | null;
  lateInterest: number | null;
  /** Lo que se debe hoy. */
  currentDebt: number;
  /** Intereses que faltan según el contrato, sin los ya causados. */
  futureInterest: number | null;
  /** Seguros, cargos y mora que faltan según el contrato, sin los ya causados. */
  futureCharges: number | null;
  /** Intereses + seguros + cargos que faltan: lo que cuesta la deuda de aquí en adelante. */
  pendingCost: number | null;
  /** Lo que falta de las cuotas pendientes. */
  projectedTotal: number;
  /** Capital de las cuotas guardadas que no cuadra con el cálculo de hoy (0 si coinciden). */
  principalGap: number;
  /** Incluye intereses calculados por FerFinance hasta hoy (el banco puede dar otro valor). */
  estimated: boolean;
  notes: string[];
};

/** Totales en pesos de la posición de los créditos (lo de otra moneda, con la tasa de referencia). */
export type DebtTotals = {
  currentDebt: number;
  principal: number;
  accruedInterest: number;
  lateInterest: number;
  /** Seguros y cargos causados sin pagar. */
  accruedCharges: number;
  futureInterest: number;
  futureCharges: number;
  pendingCost: number;
  projectedTotal: number;
  /** Créditos sin tabla: cuentan con lo que falta de sus cuotas y sin separar intereses. */
  withoutInfo: number;
  estimated: boolean;
};

/**
 * Reparte 100 % entre valores con un decimal, de modo que lo que se muestra sume 100 (lo que falta por el redondeo va a
 * los que más perdieron al redondear).
 */
export function percentShares(values: Dec[]): number[] {
  const total = values.reduce((s, v) => s.plus(v), ZERO);
  if (total.lte(0)) return values.map(() => 0);
  const exact = values.map((v) => v.times(1000).div(total));
  const out = exact.map((v) => v.floor().toNumber());
  const missing = 1000 - out.reduce((s, v) => s + v, 0);
  exact
    .map((v, i) => ({ i, rest: v.minus(v.floor()) }))
    .sort((a, b) => b.rest.comparedTo(a.rest) || a.i - b.i)
    .slice(0, missing)
    .forEach(({ i }) => (out[i] += 1));
  return out.map((v) => v / 10);
}

const toMoney = (d: Dec) => Number(d.toDecimalPlaces(2).toFixed(2));

/** Los totales del compromiso de un mes (en pesos, con tu parte) y las deudas a las que no les alcanza lo planeado. */
function commitmentSummary(m: MonthlyCommitment) {
  const t = m.totals;
  return {
    month: m.month,
    minimum: Number(t.minimum),
    planned: Number(t.planned),
    payment: Number(t.payment),
    alreadyPaid: Number(t.alreadyPaid),
    pending: Number(t.pending),
    overdue: Number(t.overdue),
    additional: Number(t.additional),
    oneTime: Number(t.oneTime),
    singlePayments: Number(t.singlePayments),
    shortfall: Number(t.shortfall),
    recurring: Number(t.recurring),
    converted: m.converted,
    withoutRate: m.withoutRate,
    shortfalls: m.lines
      .filter((l) => dec(l.shortfall).gt(0))
      .map((l) => ({
        key: l.key,
        name: l.name,
        currency: l.currency,
        amount: Number(l.shortfall),
      })),
  };
}

/** Qué parte de la deuda es tuya: toda (propia), la tuya (compartida) o nada (de alguien a quien ayudas). */
export function ownShare(c: Pick<OverviewCredit, 'ownership' | 'ownSharePct'>) {
  if (c.ownership === 'THIRD_PARTY') return 0;
  if (c.ownership === 'SHARED') return (c.ownSharePct ?? 50) / 100;
  return 1;
}

/** Se sabe cuánto es capital: tiene su tabla, o es una deuda sin fecha fija (toda es capital). */
const hasInfo = (c: Pick<OverviewCredit, 'mode'>) => c.mode !== 'SIMPLE';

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
  /** La posición de hoy de cada crédito activo (por id), en su moneda. */
  positions?: Map<string, CreditPositionOut>,
  /** El compromiso de este mes y del siguiente, con la misma proyección de Planear. */
  commitment?: OverviewCommitment | null,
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

  // Las sumas van con decimales (auditoría): lo de cada crédito se pasa a pesos y se redondea a centavos antes de sumar.
  const pesos = (c: OverviewCredit, v: number | null, w = 1) =>
    v === null
      ? ZERO
      : dec(v)
          .times(factorOf(c) ?? 1)
          .times(w)
          .toDecimalPlaces(2);
  let pendingTotal = ZERO;
  let ownPending = ZERO;
  let othersPending = ZERO;
  let principalOutstanding = ZERO;
  let financialCount = 0;
  let monthTotal = ZERO;
  let monthPaid = ZERO;
  let monthPending = ZERO;
  let monthInterest = ZERO;
  let overdueCount = 0;
  let overdueTotal = ZERO;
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
    const all = pesos(c, c.pendingTotal);
    const own = pesos(c, c.pendingTotal, share);
    pendingTotal = pendingTotal.plus(all);
    ownPending = ownPending.plus(own);
    othersPending = othersPending.plus(all.minus(own));
    overdueCount += c.overdueCount;
    overdueTotal = overdueTotal.plus(pesos(c, c.overdueTotal));
    if (hasInfo(c) && c.principalOutstanding !== null) {
      financialCount++;
      principalOutstanding = principalOutstanding.plus(
        pesos(c, c.principalOutstanding),
      );
    }
    // Con lo ya pagado de las cuotas que corrigió una conciliación con el banco.
    for (const i of [...c.installments, ...c.carriedInstallments]) {
      if (!i.dueDate.startsWith(month)) continue;
      if (i.status === 'PAID') {
        monthTotal = monthTotal.plus(pesos(c, i.amount));
        monthPaid = monthPaid.plus(pesos(c, i.paidAmount ?? i.amount));
      } else if (i.status === 'PENDING') {
        // Una cuota pagada en parte: lo cubierto ya está pagado y solo falta el resto (lo mismo que el compromiso).
        monthTotal = monthTotal.plus(pesos(c, i.amount));
        monthPaid = monthPaid.plus(pesos(c, i.coveredAmount));
        monthPending = monthPending.plus(pesos(c, i.remaining));
      }
      monthInterest = monthInterest.plus(pesos(c, i.interestPart ?? 0));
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

  // La posición de hoy en pesos, con decimales. Cada crédito se redondea a centavos antes de sumar: los totales son la
  // suma de lo que se muestra de cada uno.
  const inPesos = (c: OverviewCredit, v: Dec | number | null, w: number) =>
    v === null
      ? ZERO
      : dec(v)
          .times(factorOf(c) ?? 1)
          .times(w)
          .toDecimalPlaces(2);
  const totalsOf = (
    weight: (c: OverviewCredit) => number,
  ): DebtTotals | null => {
    if (!positions) return null;
    const t = {
      currentDebt: ZERO,
      principal: ZERO,
      accruedInterest: ZERO,
      lateInterest: ZERO,
      accruedCharges: ZERO,
      futureInterest: ZERO,
      futureCharges: ZERO,
      pendingCost: ZERO,
      projectedTotal: ZERO,
    };
    let withoutInfo = 0;
    let estimated = false;
    for (const c of active) {
      const p = positions.get(c.id);
      const w = weight(c);
      if (!p || w <= 0) continue;
      const add = (key: keyof typeof t, v: Dec | number | null) => {
        t[key] = t[key].plus(inPesos(c, v, w));
      };
      add('currentDebt', p.currentDebt);
      add('projectedTotal', p.projectedTotal);
      if ((c.currency ?? 'COP') !== 'COP') estimated = true;
      if (p.kind === 'SIMPLE') {
        withoutInfo++;
        continue;
      }
      add('principal', p.principal);
      add('accruedInterest', p.interest);
      add('lateInterest', p.lateInterest);
      add('accruedCharges', dec(p.insurance ?? 0).plus(p.fees ?? 0));
      add('futureInterest', p.futureInterest);
      add('futureCharges', p.futureCharges);
      add('pendingCost', p.pendingCost);
      if (p.estimated) estimated = true;
    }
    return {
      currentDebt: toMoney(t.currentDebt),
      principal: toMoney(t.principal),
      accruedInterest: toMoney(t.accruedInterest),
      lateInterest: toMoney(t.lateInterest),
      accruedCharges: toMoney(t.accruedCharges),
      futureInterest: toMoney(t.futureInterest),
      futureCharges: toMoney(t.futureCharges),
      pendingCost: toMoney(t.pendingCost),
      projectedTotal: toMoney(t.projectedTotal),
      withoutInfo,
      estimated,
    };
  };

  // «Tu camino»: solo las deudas tuyas (propias y tu parte de las compartidas). Con plan, su fecha y su pago salen
  // de la proyección (que también tiene en cuenta lo que piensas pagar cada mes).
  const own: {
    id: string;
    kind: 'credit' | 'card';
    name: string;
    endDate: string | null;
    monthly: number;
    pending: number;
    /** Lo que se debe hoy (la posición); sin ella, lo que falta de las cuotas. */
    debtNow: number;
    financial: boolean;
    hasPlan: boolean;
    freedKind: FreedKind | null;
    redirectedTo: string | null;
  }[] = active
    .filter((c) => ownShare(c) > 0)
    .map((c) => {
      const p = planOf.get(`credit:${c.id}`);
      return {
        id: c.id,
        kind: 'credit' as const,
        name: c.name,
        endDate: p?.payoffDate ?? lastPendingDate(c),
        monthly: toMoney(
          pesos(c, p?.freedMonthly ?? c.installmentAmount, ownShare(c)),
        ),
        pending: toMoney(pesos(c, c.pendingTotal, ownShare(c))),
        debtNow: positions?.has(c.id)
          ? toMoney(inPesos(c, positions.get(c.id)!.currentDebt, ownShare(c)))
          : toMoney(pesos(c, c.pendingTotal, ownShare(c))),
        financial: hasInfo(c),
        hasPlan: p?.hasPlan ?? false,
        freedKind: p?.freedKind ?? null,
        redirectedTo: p?.redirectedTo ?? null,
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
          debtNow: roundMoney(debt),
          financial: true,
          hasPlan: p.hasPlan,
          freedKind: p.freedKind ?? null,
          redirectedTo: p.redirectedTo ?? null,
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
  // Sin fecha fija ni un pago sugerido o un plan, no se sabe cuándo termina: no se inventa.
  for (const c of active)
    if (c.open && c.open.owed > 0 && ownShare(c) > 0)
      if (!planOf.get(`credit:${c.id}`)?.payoffDate)
        pendingReasons.push(
          `Falta saber cuánto le abonas a «${c.name}» cada mes: escribe un pago sugerido o hazle un plan.`,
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

  // Cuánto es cada crédito dentro del «Capital pendiente»: las mismas filas y el mismo redondeo que ese total.
  const withPrincipal = active.filter(
    (c) =>
      hasInfo(c) &&
      c.principalOutstanding !== null &&
      pesos(c, c.principalOutstanding).gt(0),
  );
  const shares = percentShares(
    withPrincipal.map((c) => pesos(c, c.principalOutstanding)),
  );
  const distribution = {
    total: toMoney(principalOutstanding),
    slices: withPrincipal.map((c, i) => {
      const p = positions?.get(c.id) ?? null;
      const plan = planOf.get(`credit:${c.id}`);
      return {
        creditId: c.id,
        name: c.name,
        /** Todo lo de aquí va en pesos (lo de otra moneda, con la tasa de referencia). */
        converted: (c.currency ?? 'COP') !== 'COP',
        ownership: c.ownership,
        principal: toMoney(pesos(c, c.principalOutstanding)),
        pct: shares[i],
        currentDebt: p ? toMoney(pesos(c, p.currentDebt)) : null,
        accruedInterest: p
          ? toMoney(pesos(c, p.interest).plus(pesos(c, p.lateInterest)))
          : null,
        pendingCost: p ? toMoney(pesos(c, p.pendingCost)) : null,
        projectedTotal: p ? toMoney(pesos(c, p.projectedTotal)) : null,
        payoffDate: plan ? plan.payoffDate : lastPendingDate(c),
      };
    }),
    /** Lo que se debe y no está en la dona: créditos sin tasa (no dicen cuánto es capital) y tarjetas. */
    apart: [
      ...active
        .filter((c) => !hasInfo(c) && c.pendingTotal > 0)
        .map((c) => ({
          id: c.id,
          kind: 'credit' as const,
          name: c.name,
          amount: toMoney(pesos(c, c.pendingTotal)),
        })),
      ...cardsWithDebt
        .filter((c) => c.baseDebt !== null)
        .map((c) => ({
          id: c.id,
          kind: 'card' as const,
          name: c.name,
          amount: toMoney(dec(c.baseDebt ?? -c.balance)),
        })),
    ],
  };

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
      withoutInfo: allActive.filter((c) => !hasInfo(c)).length,
    },
    pendingTotal: toMoney(pendingTotal),
    ownPending: toMoney(ownPending),
    othersPending: toMoney(othersPending),
    /** Capital pendiente de los créditos con información financiera (los demás no lo dicen). */
    principalOutstanding: toMoney(principalOutstanding),
    distribution,
    month: {
      key: month,
      total: toMoney(monthTotal),
      paid: toMoney(monthPaid),
      pending: toMoney(monthPending),
      interest: toMoney(monthInterest),
    },
    overdue: { count: overdueCount, total: toMoney(overdueTotal) },
    nextDue,
    /** La deuda de hoy y lo que falta según el contrato, por crédito y en total (en pesos). Null sin posiciones. */
    debt: positions
      ? {
          all: totalsOf(() => 1),
          own: totalsOf(ownShare),
          credits: active.map((c) => ({
            creditId: c.id,
            name: c.name,
            currency: c.currency ?? 'COP',
            ownShare: ownShare(c),
            /** Pesos por unidad de la moneda del crédito (1 en pesos). */
            factor: factorOf(c) ?? 1,
            position: positions.get(c.id) ?? null,
          })),
        }
      : null,
    path: {
      /** Lo que debes hoy de tus deudas: lo que pide cancelarlas (créditos) y el saldo (tarjetas que cuentan). */
      currentDebt: toMoney(own.reduce((s, c) => s.plus(dec(c.debtNow)), ZERO)),
      /** Lo que falta pagar de tus deudas con lo que piden sus cuotas (con intereses futuros). */
      projectedTotal: toMoney(
        own.reduce((s, c) => s.plus(dec(c.pending)), ZERO),
      ),
      /**
       * Lo que pagas cada mes en cuotas desde el próximo mes (sin abonos únicos ni deudas de un solo pago). Sin la
       * proyección, la suma de lo que pagan tus deudas al mes.
       */
      monthlyCommitted: commitment
        ? Number(commitment.next.totals.recurring)
        : toMoney(own.reduce((s, c) => s.plus(dec(c.monthly)), ZERO)),
      /** El compromiso de este mes y del siguiente (el detalle, en GET /credits/commitment). */
      commitment: commitment
        ? {
            current: commitmentSummary(commitment.current),
            next: commitmentSummary(commitment.next),
          }
        : null,
      nextToFinish: next
        ? {
            creditId: next.id,
            kind: next.kind,
            name: next.name,
            endDate: next.endDate,
            freedMonthly: next.monthly,
            freedKind: next.freedKind,
            redirectedTo: next.redirectedTo,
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
          freedKind: c.freedKind,
          redirectedTo: c.redirectedTo,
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
