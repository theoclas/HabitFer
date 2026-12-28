import {
  CreditAdjustmentStatus,
  CreditReconciliationStatus,
  type Prisma,
} from '@prisma/client';
import { parseDateKey, toDateKey } from '../common/date.utils';
import { cleanText, validDateKey } from '../export/export.utils';
import { looksLikeCardNumber } from './dto/validators';
import {
  INSTALLMENT_CHOICES,
  RECONCILE_CONCEPTS,
  type CorrectionView,
} from './engine';
import {
  instant,
  isObj,
  MAX_DATE,
  moneyOrZero,
  num,
  type Obj,
} from './finance-backup.utils';

/**
 * Respaldo v8: las conciliaciones de un crédito con el banco y sus correcciones. Al importar, lo que se mostró ese día
 * se revisa campo por campo (la pantalla lo vuelve a dibujar) y las correcciones quedan solo como historia: ya no se
 * pueden deshacer.
 */

export const RECONCILE_BACKUP_INCLUDE = {
  orderBy: { createdAt: 'asc' },
  include: { adjustment: true },
} satisfies Prisma.Credit$reconciliationsArgs;

type Row = Prisma.CreditReconciliationGetPayload<{
  include: { adjustment: true };
}>;

export function exportReconciliation(r: Row) {
  const a = r.adjustment;
  return {
    termsId: r.termsId,
    date: toDateKey(r.statementDate),
    principal: num(r.bankPrincipal),
    interest: num(r.bankInterest),
    lateInterest: num(r.bankLateInterest),
    insurance: num(r.bankInsurance),
    fees: num(r.bankFees),
    total: num(r.bankTotal),
    nextPayment: num(r.bankNextPayment),
    nextDueDate: r.bankNextDueDate ? toDateKey(r.bankNextDueDate) : null,
    status: r.status,
    result: r.result,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
    adjustment: a
      ? {
          fromTermsId: a.fromTermsId,
          toTermsId: a.toTermsId,
          status: a.status,
          options: a.options,
          summary: a.summary,
          createdAt: a.createdAt.toISOString(),
          undoneAt: a.undoneAt?.toISOString() ?? null,
          undoReason: a.undoReason,
        }
      : null,
  };
}

// ——— Leer ———

const MONEY = /^-?\d{1,13}(\.\d{1,2})?$/;
const MAX_ITEMS = 1_000;
const texts = (v: unknown, max: number) => cleanText(v, max) ?? '';
const amount = (v: unknown) =>
  typeof v === 'string' && MONEY.test(v) ? v : null;
const day = (v: unknown) => validDateKey(v, MAX_DATE);
const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
const count = (v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 100_000
    ? v
    : null;
const oneOf = <T extends string>(v: unknown, options: readonly T[]) =>
  options.find((o) => o === v) ?? null;
const items = (v: unknown) =>
  (Array.isArray(v) ? v : []).filter(isObj).slice(0, MAX_ITEMS);

const rowsFrom = (v: unknown) =>
  items(v).flatMap((r) => {
    const concept = oneOf(r.concept, RECONCILE_CONCEPTS);
    if (!concept) return [];
    const value = concept === 'NEXT_DUE_DATE' ? day : amount;
    return [
      {
        concept,
        ours: value(r.ours),
        bank: value(r.bank),
        derived: r.derived === true,
        difference: amount(r.difference),
        days: count(r.days),
        matches: bool(r.matches),
      },
    ];
  });

const causesFrom = (v: unknown) =>
  items(v).map((c) => ({
    code: texts(c.code, 40),
    title: texts(c.title, 200),
    text: texts(c.text, 1_000),
    certainty: oneOf(c.certainty, ['EXACT', 'LIKELY', 'CHECK']) ?? 'CHECK',
    harmless: c.harmless === true,
    concepts: (Array.isArray(c.concepts) ? c.concepts : []).flatMap((k) => {
      const concept = oneOf(k, RECONCILE_CONCEPTS);
      return concept ? [concept] : [];
    }),
    amount: amount(c.amount),
    action: texts(c.action, 40),
  }));

const messagesFrom = (v: unknown) =>
  items(v).map((m) => ({
    level: oneOf(m.level, ['error', 'warning', 'info']) ?? 'info',
    code: texts(m.code, 40),
    text: texts(m.text, 1_000),
  }));

function resultFrom(v: unknown) {
  const r = isObj(v) ? v : {};
  return {
    rows: rowsFrom(r.rows),
    causes: causesFrom(r.causes),
    action: texts(r.action, 40),
    messages: messagesFrom(r.messages),
  };
}

function viewFrom(v: unknown): CorrectionView {
  const r = isObj(v) ? v : {};
  const money = (k: string) => amount(r[k]) ?? '0.00';
  return {
    principal: money('principal'),
    interest: money('interest'),
    lateInterest: money('lateInterest'),
    insurance: money('insurance'),
    fees: money('fees'),
    currentDebt: money('currentDebt'),
    nextDueDate: day(r.nextDueDate),
    nextPayment: amount(r.nextPayment),
    installment: amount(r.installment),
    installments: count(r.installments) ?? 0,
    overdue: count(r.overdue) ?? 0,
    endDate: day(r.endDate),
    futureInterest: money('futureInterest'),
    futureCharges: money('futureCharges'),
    projectedTotal: money('projectedTotal'),
  };
}

function summaryFrom(v: unknown) {
  const r = isObj(v) ? v : {};
  const check = isObj(r.check) ? r.check : {};
  return {
    before: viewFrom(r.before),
    after: viewFrom(r.after),
    check: {
      status:
        oneOf(check.status, Object.values(CreditReconciliationStatus)) ??
        CreditReconciliationStatus.DIFFERENT,
      rows: rowsFrom(check.rows),
      causes: causesFrom(check.causes),
    },
    dropped: items(r.dropped).flatMap((o) => {
      const dueDate = day(o.dueDate);
      return dueDate
        ? [
            {
              dueDate,
              left: amount(o.left) ?? '0.00',
              partial: o.partial === true,
            },
          ]
        : [];
    }),
    messages: messagesFrom(r.messages),
  };
}

function adjustmentFrom(a: Obj) {
  const undone = a.status === CreditAdjustmentStatus.UNDONE;
  const options = isObj(a.options) ? a.options : {};
  return {
    backupFromTermsId: typeof a.fromTermsId === 'string' ? a.fromTermsId : null,
    backupToTermsId: typeof a.toTermsId === 'string' ? a.toTermsId : null,
    data: {
      status: undone
        ? CreditAdjustmentStatus.UNDONE
        : CreditAdjustmentStatus.APPLIED,
      options: {
        installment: oneOf(options.installment, INSTALLMENT_CHOICES),
        bankDayCount: bool(options.bankDayCount),
      },
      summary: summaryFrom(a.summary) as unknown as Prisma.InputJsonValue,
      createdAt: instant(a.createdAt) ?? new Date(),
      undoneAt: undone ? (instant(a.undoneAt) ?? new Date()) : null,
      undoReason: undone ? cleanText(a.undoReason, 300) : null,
    },
  };
}

/** Las conciliaciones de un crédito del respaldo. Las que no traen fecha ni estado se descartan. */
export function reconciliationsFrom(v: unknown) {
  return items(v).flatMap((r) => {
    const date = day(r.date);
    const status = oneOf(r.status, Object.values(CreditReconciliationStatus));
    if (!date || !status) return [];
    const due = day(r.nextDueDate);
    const note = cleanText(r.note, 300);
    return [
      {
        backupTermsId: typeof r.termsId === 'string' ? r.termsId : null,
        adjustment: isObj(r.adjustment) ? adjustmentFrom(r.adjustment) : null,
        data: {
          statementDate: parseDateKey(date),
          bankPrincipal: moneyOrZero(r.principal),
          bankInterest: moneyOrZero(r.interest),
          bankLateInterest: moneyOrZero(r.lateInterest),
          bankInsurance: moneyOrZero(r.insurance),
          bankFees: moneyOrZero(r.fees),
          bankTotal: moneyOrZero(r.total),
          bankNextPayment: moneyOrZero(r.nextPayment),
          bankNextDueDate: due ? parseDateKey(due) : null,
          status,
          result: resultFrom(r.result),
          note: note && !looksLikeCardNumber(note) ? note : null,
          createdAt: instant(r.createdAt) ?? new Date(),
        },
      },
    ];
  });
}

export type ReconciliationImport = ReturnType<
  typeof reconciliationsFrom
>[number];
