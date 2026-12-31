import {
  CardDetailMode,
  CardPurchaseKind,
  CardPurchaseLedger,
  CardPurchaseStatus,
  CreditAmortizationSystem,
  CreditRateKind,
  CreditRateSource,
  FinanceAccountKind,
  FinanceFxSource,
  FinanceOccurrenceStatus,
  FinanceRecurrence,
  FinanceTxType,
  FinanceWeekendShift,
  PaymentPlanStepKind,
  type Prisma,
} from '@prisma/client';
import { parseDateKey, toDateKey } from '../common/date.utils';
import {
  cleanText,
  normTitle,
  oneOf,
  validDateKey,
} from '../export/export.utils';
import { PrismaService } from '../prisma/prisma.service';
import { maxInterval, occurrencesBetween } from './engine';
import { ruleOf } from './fernance-recurring.service';
import { decimalToNumber } from './fernance.utils';
import {
  instant,
  intIn,
  isObj,
  list,
  MAX_DATE,
  money,
  moneyOrZero,
  num,
  rateText,
  str,
  type Obj,
} from './finance-backup.utils';

/**
 * Respaldo v5: lo de la fase 3 de FerFinance. Tarjetas (datos, extractos y compras a cuotas), tasas de cambio, lo que se
 * repite (con cada vez confirmada o saltada) y los planes de pago. Importar suma lo que falta y nunca cambia lo que ya
 * existe; lo que no cuadra (una cuenta que no es tarjeta, un movimiento que no llegó) se salta en vez de inventarlo.
 */

const keyOf = (d: Date | null) => (d ? toDateKey(d) : null);
const text = (v: { toString(): string } | null) =>
  v === null ? null : v.toString();
const FX_CURRENCIES = ['USD', 'EUR'];
const ALL_CURRENCIES = ['COP', 'USD', 'EUR'];
const CARD_SYSTEMS = [
  CreditAmortizationSystem.GERMAN,
  CreditAmortizationSystem.FRENCH,
];
const date = (v: unknown) => validDateKey(v, MAX_DATE);
function pick<T extends string>(v: unknown, values: readonly T[]): T | null {
  return typeof v === 'string' && (values as readonly string[]).includes(v)
    ? (v as T)
    : null;
}

export type PlanningImportReport = {
  cardProfiles: number;
  cardStatements: number;
  cardPurchases: number;
  fxRates: number;
  recurrings: number;
  recurringOccurrences: number;
  paymentPlans: number;
};

export async function exportPlanning(prisma: PrismaService, userId: string) {
  const [profiles, statements, purchases, rates, recurrings, plans] =
    await Promise.all([
      prisma.creditCardProfile.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.creditCardStatement.findMany({
        where: { userId },
        orderBy: [{ accountId: 'asc' }, { statementDate: 'asc' }],
      }),
      prisma.creditCardPurchase.findMany({
        where: { userId },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.financeFxRate.findMany({
        where: { userId },
        orderBy: [{ currency: 'asc' }, { date: 'asc' }],
      }),
      prisma.financeRecurring.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        include: { occurrences: { orderBy: { dueDate: 'asc' } } },
      }),
      prisma.financePaymentPlan.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        include: {
          steps: { orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] },
        },
      }),
    ]);
  return {
    cards: profiles.map((p) => ({
      accountId: p.accountId,
      detailMode: p.detailMode,
      detailSince: keyOf(p.detailSince),
      franchise: p.franchise,
      creditLimit: num(p.creditLimit),
      availableReported: num(p.availableReported),
      availableReportedAt: keyOf(p.availableReportedAt),
      statementDay: p.statementDay,
      dueDay: p.dueDay,
      rateInput: text(p.rateInput),
      rateKind: p.rateKind,
      eaRate: text(p.eaRate),
      monthlyRate: text(p.monthlyRate),
      rateSource: p.rateSource,
      handlingFee: num(p.handlingFee),
      plannedPayment: num(p.plannedPayment),
      defaultInstallments: p.defaultInstallments,
      extraEffect: p.extraEffect,
      payFromAccountId: p.payFromAccountId,
    })),
    cardStatements: statements.map((s) => ({
      accountId: s.accountId,
      statementDate: toDateKey(s.statementDate),
      dueDate: toDateKey(s.dueDate),
      totalDue: decimalToNumber(s.totalDue),
      minimumDue: num(s.minimumDue),
      interestCharged: num(s.interestCharged),
      feesCharged: num(s.feesCharged),
      note: s.note,
    })),
    cardPurchases: purchases.map((p) => ({
      id: p.id,
      accountId: p.accountId,
      kind: p.kind,
      description: p.description,
      date: toDateKey(p.date),
      amount: decimalToNumber(p.amount),
      originalAmount: num(p.originalAmount),
      originalCurrency: p.originalCurrency,
      installments: p.installments,
      system: p.system,
      hasInterest: p.hasInterest,
      rateInput: text(p.rateInput),
      rateKind: p.rateKind,
      monthlyRate: text(p.monthlyRate),
      rateSource: p.rateSource,
      paidInstallmentsDeclared: p.paidInstallmentsDeclared,
      balanceDate: keyOf(p.balanceDate),
      balanceDeclared: num(p.balanceDeclared),
      firstDueDate: keyOf(p.firstDueDate),
      status: p.status,
      closedAt: p.closedAt?.toISOString() ?? null,
      redeferredIntoId: p.redeferredIntoId,
      ledger: p.ledger,
      transactionId: p.transactionId,
      previousMonthlyRate: text(p.previousMonthlyRate),
      previousSystem: p.previousSystem,
      previousInstallments: p.previousInstallments,
      note: p.note,
    })),
    fxRates: rates.map((r) => ({
      currency: r.currency,
      date: toDateKey(r.date),
      rate: decimalToNumber(r.rate),
      source: r.source,
      note: r.note,
    })),
    recurrings: recurrings.map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      amount: decimalToNumber(r.amount),
      estimated: r.estimated,
      family: r.family,
      extraordinary: r.extraordinary,
      accountId: r.accountId,
      toAccountId: r.toAccountId,
      categoryId: r.categoryId,
      frequency: r.frequency,
      intervalCount: r.intervalCount,
      dayOfMonth: r.dayOfMonth,
      secondDay: r.secondDay,
      month: r.month,
      startDate: toDateKey(r.startDate),
      endDate: keyOf(r.endDate),
      weekendShift: r.weekendShift,
      note: r.note,
      archivedAt: r.archivedAt?.toISOString() ?? null,
      occurrences: r.occurrences.map((o) => ({
        dueDate: toDateKey(o.dueDate),
        status: o.status,
        transactionId: o.transactionId,
        linked: o.linked,
      })),
    })),
    paymentPlans: plans.map((p) => ({
      creditId: p.creditId,
      cardAccountId: p.cardAccountId,
      fromAccountId: p.fromAccountId,
      note: p.note,
      steps: p.steps.map((s) => ({
        kind: s.kind,
        amount: num(s.amount),
        startDate: keyOf(s.startDate),
        endDate: keyOf(s.endDate),
        repetitions: s.repetitions,
        dayOfMonth: s.dayOfMonth,
        afterCreditId: s.afterCreditId,
        afterCardAccountId: s.afterCardAccountId,
        label: s.label,
      })),
    })),
  };
}

/** Los movimientos que enlazan las compras de tarjeta y lo que se repite (hay que saber su id nuevo). */
export function referencedTxIds(body: Obj): Set<string> {
  const ids = new Set<string>();
  for (const p of list(body.cardPurchases).filter(isObj))
    if (typeof p.transactionId === 'string') ids.add(p.transactionId);
  for (const r of list(body.recurrings).filter(isObj))
    for (const o of list(r.occurrences).filter(isObj))
      if (typeof o.transactionId === 'string') ids.add(o.transactionId);
  return ids;
}

type Maps = {
  accountMap: Map<string, string>;
  categoryMap: Map<string, string>;
  creditMap: Map<string, string>;
  txMap: Map<string, string>;
};

export async function importPlanning(
  prisma: PrismaService,
  userId: string,
  body: Obj,
  maps: Maps,
  report: PlanningImportReport,
) {
  const accounts = await prisma.financeAccount.findMany({
    where: { userId },
    select: { id: true, kind: true },
  });
  const kindOf = new Map(accounts.map((a) => [a.id, a.kind]));
  const mapped = (v: unknown) =>
    typeof v === 'string' ? (maps.accountMap.get(v) ?? null) : null;
  const card = (v: unknown) => {
    const id = mapped(v);
    return id && kindOf.get(id) === FinanceAccountKind.CREDIT_CARD ? id : null;
  };
  const cash = (v: unknown) => {
    const id = mapped(v);
    return id && kindOf.get(id) !== FinanceAccountKind.CREDIT_CARD ? id : null;
  };

  await importFx(prisma, userId, body.fxRates, report);
  await importCards(prisma, userId, body, card, cash, maps, report);
  await importRecurrings(prisma, userId, body.recurrings, mapped, maps, report);
  await importPlans(
    prisma,
    userId,
    body.paymentPlans,
    card,
    cash,
    maps,
    report,
  );
}

async function importFx(
  prisma: PrismaService,
  userId: string,
  value: unknown,
  report: PlanningImportReport,
) {
  const data: Prisma.FinanceFxRateCreateManyInput[] = [];
  for (const r of list(value).filter(isObj)) {
    const currency = str(r.currency);
    const d = date(r.date);
    const rate =
      typeof r.rate === 'number' && r.rate >= 100 && r.rate <= 100000
        ? Math.round(r.rate * 10000) / 10000
        : null;
    const source = pick(r.source, Object.values(FinanceFxSource));
    if (
      !currency ||
      !FX_CURRENCIES.includes(currency) ||
      !d ||
      !rate ||
      !source
    )
      continue;
    data.push({
      userId,
      currency,
      date: parseDateKey(d),
      rate,
      source,
      note: cleanText(r.note, 120),
    });
  }
  // La misma moneda, tipo y día ya anotada: se queda la que había.
  if (data.length)
    report.fxRates += (
      await prisma.financeFxRate.createMany({ data, skipDuplicates: true })
    ).count;
}

/** La tasa de una tarjeta o una compra: completa (forma, tasa y normalizada) o ninguna. */
function rateFields(r: Obj, withEa: boolean) {
  const input = rateText(r.rateInput, 1000);
  const kind = pick(r.rateKind, Object.values(CreditRateKind));
  const monthly = rateText(r.monthlyRate, 0.2);
  const ea = withEa ? rateText(r.eaRate, 10) : null;
  const source = pick(r.rateSource, Object.values(CreditRateSource));
  if (
    !input ||
    !kind ||
    !monthly ||
    (withEa && !ea) ||
    !source ||
    source === 'NONE'
  )
    return {
      rateInput: null,
      rateKind: null,
      monthlyRate: null,
      ...(withEa ? { eaRate: null } : {}),
      rateSource: CreditRateSource.NONE,
    };
  return {
    rateInput: input,
    rateKind: kind,
    monthlyRate: monthly,
    ...(withEa ? { eaRate: ea } : {}),
    rateSource: source,
  };
}

async function importCards(
  prisma: PrismaService,
  userId: string,
  body: Obj,
  card: (v: unknown) => string | null,
  cash: (v: unknown) => string | null,
  maps: Maps,
  report: PlanningImportReport,
) {
  // Datos de cada tarjeta: solo si todavía no tiene.
  const withProfile = new Set(
    (
      await prisma.creditCardProfile.findMany({
        where: { userId },
        select: { accountId: true },
      })
    ).map((p) => p.accountId),
  );
  for (const r of list(body.cards).filter(isObj)) {
    const accountId = card(r.accountId);
    if (!accountId || withProfile.has(accountId)) continue;
    let statementDay = intIn(r.statementDay, 1, 31);
    let dueDay = intIn(r.dueDay, 1, 31);
    if (!statementDay || !dueDay || statementDay === dueDay)
      statementDay = dueDay = null;
    const reportedAt = date(r.availableReportedAt);
    const reported = moneyOrZero(r.availableReported);
    await prisma.creditCardProfile.create({
      data: {
        userId,
        accountId,
        detailMode: oneOf(
          r.detailMode,
          Object.values(CardDetailMode),
          CardDetailMode.SIMPLE,
        ),
        detailSince: date(r.detailSince)
          ? parseDateKey(date(r.detailSince) as string)
          : null,
        franchise: cleanText(r.franchise, 20),
        creditLimit: money(r.creditLimit),
        availableReported: reportedAt && reported !== null ? reported : null,
        availableReportedAt:
          reportedAt && reported !== null ? parseDateKey(reportedAt) : null,
        statementDay,
        dueDay,
        ...rateFields(r, true),
        handlingFee: money(r.handlingFee),
        plannedPayment: money(r.plannedPayment),
        defaultInstallments: intIn(r.defaultInstallments, 1, 120),
        extraEffect:
          r.extraEffect === 'REDUCE_TERM' ||
          r.extraEffect === 'REDUCE_INSTALLMENT'
            ? r.extraEffect
            : null,
        payFromAccountId: cash(r.payFromAccountId),
      },
    });
    withProfile.add(accountId);
    report.cardProfiles++;
  }

  // Extractos: el mismo corte de la misma tarjeta ya está → se queda el que había.
  const statements: Prisma.CreditCardStatementCreateManyInput[] = [];
  for (const r of list(body.cardStatements).filter(isObj)) {
    const accountId = card(r.accountId);
    const cut = date(r.statementDate);
    const due = date(r.dueDate);
    const total = moneyOrZero(r.totalDue);
    if (!accountId || !cut || !due || due <= cut || total === null) continue;
    const minimum = moneyOrZero(r.minimumDue);
    statements.push({
      userId,
      accountId,
      statementDate: parseDateKey(cut),
      dueDate: parseDateKey(due),
      totalDue: total,
      minimumDue: minimum !== null && minimum <= total ? minimum : null,
      interestCharged: moneyOrZero(r.interestCharged),
      feesCharged: moneyOrZero(r.feesCharged),
      note: cleanText(r.note, 300),
    });
  }
  if (statements.length)
    report.cardStatements += (
      await prisma.creditCardStatement.createMany({
        data: statements,
        skipDuplicates: true,
      })
    ).count;

  // Compras a cuotas: la misma (tarjeta, tipo, día, valor y descripción) ya está → se usa esa.
  const existing = await prisma.creditCardPurchase.findMany({
    where: { userId },
    select: {
      id: true,
      accountId: true,
      kind: true,
      date: true,
      amount: true,
      description: true,
      transactionId: true,
    },
  });
  const purchaseKey = (
    accountId: string,
    kind: string,
    day: string,
    amount: number,
    description: string,
  ) =>
    `${accountId}|${kind}|${day}|${Math.round(amount)}|${normTitle(description)}`;
  const seen = new Map(
    existing.map((p) => [
      purchaseKey(
        p.accountId,
        p.kind,
        toDateKey(p.date),
        decimalToNumber(p.amount),
        p.description,
      ),
      p.id,
    ]),
  );
  const linked = new Set(
    existing.map((p) => p.transactionId).filter((id): id is string => !!id),
  );
  const rows = list(body.cardPurchases).filter(isObj);
  const txIds = rows
    .map((r) =>
      typeof r.transactionId === 'string'
        ? maps.txMap.get(r.transactionId)
        : undefined,
    )
    .filter((id): id is string => !!id);
  const txs = new Map(
    (
      await prisma.financeTransaction.findMany({
        where: { userId, id: { in: txIds } },
        select: { id: true, accountId: true, type: true },
      })
    ).map((t) => [t.id, t]),
  );
  const purchaseMap = new Map<string, string>();
  const redeferred: { id: string; into: string }[] = [];
  for (const r of rows) {
    const accountId = card(r.accountId);
    const description = cleanText(r.description, 120);
    const day = date(r.date);
    const amount = money(r.amount);
    const kind = pick(r.kind, Object.values(CardPurchaseKind));
    const ledger = pick(r.ledger, Object.values(CardPurchaseLedger));
    const installments = intIn(r.installments, 1, 120);
    if (
      !accountId ||
      !description ||
      !day ||
      !amount ||
      !kind ||
      !ledger ||
      !installments
    )
      continue;
    const k = purchaseKey(accountId, kind, day, amount, description);
    const found = seen.get(k);
    if (found) {
      if (typeof r.id === 'string') purchaseMap.set(r.id, found);
      continue;
    }
    // Una compra anotada como gasto necesita su gasto en esta tarjeta; si no llegó, no se inventa.
    let transactionId: string | null = null;
    if (ledger !== CardPurchaseLedger.IN_BALANCE) {
      const txId =
        typeof r.transactionId === 'string'
          ? maps.txMap.get(r.transactionId)
          : undefined;
      const tx = txId ? txs.get(txId) : undefined;
      if (
        !tx ||
        tx.accountId !== accountId ||
        tx.type !== FinanceTxType.EXPENSE ||
        linked.has(tx.id)
      )
        continue;
      transactionId = tx.id;
    }
    const originalAmount = money(r.originalAmount);
    const originalCurrency = str(r.originalCurrency);
    const original =
      originalAmount &&
      originalCurrency &&
      ALL_CURRENCIES.includes(originalCurrency);
    const balanceDate = date(r.balanceDate);
    const balanceDeclared = moneyOrZero(r.balanceDeclared);
    const firstDue = date(r.firstDueDate);
    const created = await prisma.creditCardPurchase.create({
      data: {
        userId,
        accountId,
        kind,
        description,
        date: parseDateKey(day),
        amount,
        originalAmount: original ? originalAmount : null,
        originalCurrency: original ? originalCurrency : null,
        installments,
        system: oneOf(r.system, CARD_SYSTEMS, CreditAmortizationSystem.GERMAN),
        hasInterest: r.hasInterest !== false,
        ...rateFields(r, false),
        paidInstallmentsDeclared: intIn(r.paidInstallmentsDeclared, 0, 120),
        balanceDate:
          balanceDate && balanceDeclared !== null
            ? parseDateKey(balanceDate)
            : null,
        balanceDeclared:
          balanceDate && balanceDeclared !== null ? balanceDeclared : null,
        firstDueDate: firstDue ? parseDateKey(firstDue) : null,
        status: oneOf(
          r.status,
          Object.values(CardPurchaseStatus),
          CardPurchaseStatus.ACTIVE,
        ),
        closedAt: instant(r.closedAt),
        ledger,
        transactionId,
        previousMonthlyRate: rateText(r.previousMonthlyRate, 0.2),
        previousSystem: pick(r.previousSystem, CARD_SYSTEMS),
        previousInstallments: intIn(r.previousInstallments, 1, 600),
        note: cleanText(r.note, 300),
      },
    });
    if (transactionId) linked.add(transactionId);
    seen.set(k, created.id);
    if (typeof r.id === 'string') purchaseMap.set(r.id, created.id);
    if (typeof r.redeferredIntoId === 'string')
      redeferred.push({ id: created.id, into: r.redeferredIntoId });
    report.cardPurchases++;
  }
  // Las que pasaron a un rediferido recuerdan a cuál (ya con su id nuevo).
  for (const r of redeferred) {
    const into = purchaseMap.get(r.into);
    if (into)
      await prisma.creditCardPurchase.update({
        where: { id: r.id },
        data: { redeferredIntoId: into },
      });
  }
}

async function importRecurrings(
  prisma: PrismaService,
  userId: string,
  value: unknown,
  mapped: (v: unknown) => string | null,
  maps: Maps,
  report: PlanningImportReport,
) {
  const existing = await prisma.financeRecurring.findMany({
    where: { userId },
    select: { id: true, type: true, accountId: true, name: true },
  });
  const keyFor = (type: string, accountId: string, name: string) =>
    `${type}|${accountId}|${normTitle(name)}`;
  const seen = new Map(
    existing.map((r) => [keyFor(r.type, r.accountId, r.name), r.id]),
  );
  const occurrences: Prisma.FinanceRecurringOccurrenceCreateManyInput[] = [];
  const types = [
    FinanceTxType.INCOME,
    FinanceTxType.EXPENSE,
    FinanceTxType.TRANSFER,
  ];
  for (const r of list(value).filter(isObj)) {
    const type = pick(r.type, types);
    const name = cleanText(r.name, 80);
    const amount = money(r.amount);
    const accountId = mapped(r.accountId);
    const frequency = pick(r.frequency, Object.values(FinanceRecurrence));
    const start = date(r.startDate);
    if (!type || !name || !amount || !accountId || !frequency || !start)
      continue;
    const toAccountId =
      type === FinanceTxType.TRANSFER ? mapped(r.toAccountId) : null;
    if (
      type === FinanceTxType.TRANSFER &&
      (!toAccountId || toAccountId === accountId)
    )
      continue;
    const end = date(r.endDate);
    const dayOfMonth = intIn(r.dayOfMonth, 1, 31);
    const secondDay =
      frequency === FinanceRecurrence.SEMIMONTHLY
        ? intIn(r.secondDay, 1, 31)
        : null;
    if (
      frequency === FinanceRecurrence.SEMIMONTHLY &&
      (secondDay ?? 30) <= (dayOfMonth ?? 15)
    )
      continue;
    const data = {
      type,
      name,
      amount,
      estimated: r.estimated === true,
      family: r.family === true,
      extraordinary:
        type === FinanceTxType.INCOME && typeof r.extraordinary === 'boolean'
          ? r.extraordinary
          : null,
      accountId,
      toAccountId,
      categoryId:
        type !== FinanceTxType.TRANSFER && typeof r.categoryId === 'string'
          ? (maps.categoryMap.get(r.categoryId) ?? null)
          : null,
      frequency,
      intervalCount: intIn(r.intervalCount, 1, maxInterval(frequency)) ?? 1,
      dayOfMonth,
      secondDay,
      month:
        frequency === FinanceRecurrence.YEARLY ? intIn(r.month, 1, 12) : null,
      startDate: parseDateKey(start),
      endDate: end && end >= start ? parseDateKey(end) : null,
      weekendShift: oneOf(
        r.weekendShift,
        Object.values(FinanceWeekendShift),
        FinanceWeekendShift.NONE,
      ),
      note: cleanText(r.note, 300),
      archivedAt: instant(r.archivedAt),
    };
    try {
      occurrencesBetween(ruleOf(data), start, start);
    } catch {
      continue;
    }
    const k = keyFor(type, accountId, name);
    let id = seen.get(k);
    if (!id) {
      id = (await prisma.financeRecurring.create({ data: { userId, ...data } }))
        .id;
      seen.set(k, id);
      report.recurrings++;
    }
    for (const o of list(r.occurrences).filter(isObj)) {
      const due = date(o.dueDate);
      const status = pick(o.status, Object.values(FinanceOccurrenceStatus));
      if (!due || !status) continue;
      // Una vez confirmada necesita su movimiento; si no llegó, esa vez vuelve a quedar por confirmar.
      const transactionId =
        status === FinanceOccurrenceStatus.CONFIRMED &&
        typeof o.transactionId === 'string'
          ? (maps.txMap.get(o.transactionId) ?? null)
          : null;
      if (status === FinanceOccurrenceStatus.CONFIRMED && !transactionId)
        continue;
      occurrences.push({
        userId,
        recurringId: id,
        dueDate: parseDateKey(due),
        status,
        transactionId,
        linked: transactionId !== null && o.linked === true,
      });
    }
  }
  // La misma vez ya anotada (o el movimiento ya usado por otra) → se queda la que había.
  if (occurrences.length)
    report.recurringOccurrences += (
      await prisma.financeRecurringOccurrence.createMany({
        data: occurrences,
        skipDuplicates: true,
      })
    ).count;
}

async function importPlans(
  prisma: PrismaService,
  userId: string,
  value: unknown,
  card: (v: unknown) => string | null,
  cash: (v: unknown) => string | null,
  maps: Maps,
  report: PlanningImportReport,
) {
  const existing = await prisma.financePaymentPlan.findMany({
    where: { userId },
    select: { creditId: true, cardAccountId: true },
  });
  const taken = new Set(
    existing
      .flatMap((p) => [p.creditId, p.cardAccountId])
      .filter((id): id is string => !!id),
  );
  const credits = new Set(
    (
      await prisma.credit.findMany({ where: { userId }, select: { id: true } })
    ).map((c) => c.id),
  );
  const creditOf = (v: unknown) => {
    const id = typeof v === 'string' ? maps.creditMap.get(v) : undefined;
    return id && credits.has(id) ? id : null;
  };
  for (const p of list(value).filter(isObj)) {
    const creditId = creditOf(p.creditId);
    const cardAccountId = creditId ? null : card(p.cardAccountId);
    const target = creditId ?? cardAccountId;
    if (!target || taken.has(target)) continue;
    const steps: Prisma.FinancePaymentPlanStepCreateManyPlanInput[] = [];
    let ok = true;
    for (const [i, s] of list(p.steps).filter(isObj).slice(0, 24).entries()) {
      const kind = pick(s.kind, Object.values(PaymentPlanStepKind));
      const amount = money(s.amount);
      const start = date(s.startDate);
      const end = date(s.endDate);
      if (
        !kind ||
        ((kind === 'RECURRING' || kind === 'ONE_TIME') &&
          !amount &&
          // Un crédito con solo el día: la cuota de siempre.
          !(kind === 'RECURRING' && creditId && intIn(s.dayOfMonth, 1, 31))) ||
        (kind !== 'ROLLOVER' && !start) ||
        (start && end && end < start)
      ) {
        ok = false;
        break;
      }
      let afterCreditId: string | null = null;
      let afterCardAccountId: string | null = null;
      if (kind === 'ROLLOVER') {
        afterCreditId = creditOf(s.afterCreditId);
        afterCardAccountId = afterCreditId ? null : card(s.afterCardAccountId);
        // «Al terminar otra deuda» sin esa deuda aquí: ese paso no tiene de dónde salir.
        if (
          (!afterCreditId && !afterCardAccountId) ||
          (afterCreditId ?? afterCardAccountId) === target
        )
          continue;
      }
      steps.push({
        kind,
        amount,
        startDate: start ? parseDateKey(start) : null,
        endDate: end ? parseDateKey(end) : null,
        repetitions: intIn(s.repetitions, 1, 600),
        dayOfMonth: kind === 'RECURRING' ? intIn(s.dayOfMonth, 1, 31) : null,
        afterCreditId,
        afterCardAccountId,
        label: cleanText(s.label, 80),
        sort: i,
      });
    }
    if (!ok) continue;
    await prisma.financePaymentPlan.create({
      data: {
        userId,
        creditId,
        cardAccountId,
        fromAccountId: cash(p.fromAccountId),
        note: cleanText(p.note, 300),
        steps: { createMany: { data: steps } },
      },
    });
    taken.add(target);
    report.paymentPlans++;
  }
}
